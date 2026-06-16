import type { Clock, Millis, Scheduler } from '../clock/clock';
import { systemClock, systemScheduler } from '../clock/clock';
import { BuzzerRound } from '../ordering/buzzer';
import type { Codec } from '../protocol/codec';
import { jsonCodec } from '../protocol/codec';
import type {
  BuzzerResultEntry,
  EventBroadcastMsg,
  WireMessage,
} from '../protocol/messages';
import type {
  ChannelDef,
  ChannelId,
  PlayerId,
  PlayerInfo,
  Qos,
  RoundId,
} from '../protocol/types';
import { CTRL_CHANNEL, HOST_SENDER } from '../protocol/types';
import type { IncomingMessage, PeerId, Transport, Unsubscribe } from '../transport/transport';
import { Emitter } from '../util/emitter';
import { makeRoomCode, randomId } from '../util/ids';

export interface HostEvent {
  from: PlayerId;
  channel: ChannelId;
  seq: number;
  stamp: Millis;
  order: number;
  payload: unknown;
}

export interface HostEvents extends Record<string, unknown> {
  playerJoined: PlayerInfo;
  playerLeft: { playerId: PlayerId };
  playerReady: PlayerInfo;
  event: HostEvent;
  buzzerOpen: { roundId: RoundId; fairnessWindowMs: Millis };
  buzzerResolved: { roundId: RoundId; ranking: BuzzerResultEntry[] };
  stateChanged: { rev: number; state: unknown };
}

export interface HostOptions {
  game: { name: string; protocolVersion: number };
  transport: Transport;
  channels?: ChannelDef[];
  clock?: Clock;
  scheduler?: Scheduler;
  codec?: Codec;
  maxPlayers?: number;
  initialState?: Record<string, unknown>;
  roomCode?: string;
}

interface PlayerEntry {
  info: PlayerInfo;
  peer: PeerId;
}

/**
 * The authoritative master. Owns the roster and replicated state, stamps and
 * orders events, answers clock-sync probes, and resolves buzzer rounds. It is
 * the single serialization point, which is what makes ordering well-defined.
 */
export class Host {
  readonly roomCode: string;
  readonly game: { name: string; protocolVersion: number };

  private readonly emitter = new Emitter<HostEvents>();
  private readonly transport: Transport;
  private readonly clock: Clock;
  private readonly scheduler: Scheduler;
  private readonly codec: Codec;
  private readonly maxPlayers: number;
  private readonly channels = new Map<ChannelId, ChannelDef>();

  private state: Record<string, unknown>;
  private stateRev = 0;
  private orderCounter = 0;

  private readonly players = new Map<PlayerId, PlayerEntry>();
  private readonly peerToPlayer = new Map<PeerId, PlayerId>();
  private readonly rounds = new Map<RoundId, BuzzerRound>();
  private readonly lastSeq = new Map<string, number>(); // `${playerId}:${channel}` for stale-drop
  private readonly subs: Unsubscribe[] = [];

  constructor(opts: HostOptions) {
    this.game = opts.game;
    this.transport = opts.transport;
    this.clock = opts.clock ?? systemClock;
    this.scheduler = opts.scheduler ?? systemScheduler;
    this.codec = opts.codec ?? jsonCodec;
    this.maxPlayers = opts.maxPlayers ?? 16;
    this.roomCode = opts.roomCode ?? makeRoomCode();
    this.state = { ...(opts.initialState ?? {}) };
    for (const def of opts.channels ?? []) this.channels.set(def.id, def);

    this.subs.push(this.transport.onDisconnect((peer) => this.onDisconnect(peer)));
    this.subs.push(this.transport.onMessage((msg) => this.onMessage(msg)));
  }

  on<K extends keyof HostEvents>(event: K, fn: (p: HostEvents[K]) => void): Unsubscribe {
    return this.emitter.on(event, fn);
  }

  // --- inbound ---------------------------------------------------------------

  private onMessage(incoming: IncomingMessage): void {
    const t1 = this.clock.now(); // host receive time, for clock-sync probes
    let msg: WireMessage;
    try {
      msg = this.codec.decode(incoming.data);
    } catch {
      return;
    }
    const peer = incoming.peer;
    switch (msg.t) {
      case 'hello':
        this.handleHello(peer, msg.protocolVersion, msg.game, msg.identity);
        break;
      case 'time-req':
        this.sendTo(peer, { t: 'time-resp', id: msg.id, t0: msg.t0, t1, t2: this.clock.now() });
        break;
      case 'ready':
        this.handleReady(peer, msg.ready);
        break;
      case 'event':
        this.handleEvent(peer, msg.channel, msg.seq, msg.stamp, msg.payload);
        break;
      case 'buzz': {
        const pid = this.peerToPlayer.get(peer);
        const round = this.rounds.get(msg.roundId);
        if (pid && round) round.addBuzz(pid, msg.stamp);
        break;
      }
      case 'ping':
        this.sendTo(peer, { t: 'pong', ts: msg.ts });
        break;
      default:
        break;
    }
  }

  private handleHello(
    peer: PeerId,
    protocolVersion: number,
    game: string,
    identity: PlayerInfo['identity'],
  ): void {
    if (protocolVersion !== this.game.protocolVersion || game !== this.game.name) {
      this.sendTo(peer, { t: 'reject', reason: 'incompatible-protocol' });
      return;
    }
    if (this.peerToPlayer.has(peer)) return; // already greeted
    if (this.players.size >= this.maxPlayers) {
      this.sendTo(peer, { t: 'reject', reason: 'room-full' });
      return;
    }
    const playerId = randomId('p_');
    const info: PlayerInfo = { id: playerId, identity, ready: false };
    this.players.set(playerId, { info, peer });
    this.peerToPlayer.set(peer, playerId);
    this.sendTo(peer, {
      t: 'welcome',
      protocolVersion: this.game.protocolVersion,
      playerId,
      channels: [...this.channels.values()],
      roster: this.roster(),
      state: this.state,
      stateRev: this.stateRev,
    });
    this.emitter.emit('playerJoined', info);
    this.broadcastRoster();
  }

  private handleReady(peer: PeerId, ready: boolean): void {
    const pid = this.peerToPlayer.get(peer);
    if (!pid) return;
    const entry = this.players.get(pid);
    if (!entry) return;
    entry.info.ready = ready;
    this.emitter.emit('playerReady', entry.info);
    this.broadcastRoster();
  }

  private handleEvent(
    peer: PeerId,
    channel: ChannelId,
    seq: number,
    stamp: Millis,
    payload: unknown,
  ): void {
    const pid = this.peerToPlayer.get(peer);
    if (!pid) return;
    const qos = this.qosOf(channel);
    if (qos === 'unreliable-sequenced' && this.isStale(pid, channel, seq)) return;
    const order = this.orderCounter++;
    const ev: HostEvent = { from: pid, channel, seq, stamp, order, payload };
    this.emitter.emit('event', ev);
    const bc: EventBroadcastMsg = { t: 'evt', from: pid, channel, seq, stamp, order, payload };
    this.broadcast(bc, channel, qos, peer); // to everyone except the originator
  }

  private onDisconnect(peer: PeerId): void {
    const pid = this.peerToPlayer.get(peer);
    this.peerToPlayer.delete(peer);
    if (!pid) return;
    this.players.delete(pid);
    this.emitter.emit('playerLeft', { playerId: pid });
    this.broadcastRoster();
  }

  // --- public API ------------------------------------------------------------

  /** Open a buzzer round; returns the round so callers can force-resolve it. */
  openBuzzerRound(roundId: RoundId, fairnessWindowMs = 50): BuzzerRound {
    const round = new BuzzerRound({
      roundId,
      fairnessWindowMs,
      clock: this.clock,
      scheduler: this.scheduler,
      onResolved: (ranking) => {
        this.emitter.emit('buzzerResolved', { roundId, ranking });
        this.broadcast({ t: 'buzz-resolved', roundId, ranking }, CTRL_CHANNEL, 'reliable-ordered');
      },
    });
    this.rounds.set(roundId, round);
    this.emitter.emit('buzzerOpen', { roundId, fairnessWindowMs });
    this.broadcast({ t: 'buzz-open', roundId, fairnessWindowMs }, CTRL_CHANNEL, 'reliable-ordered');
    return round;
  }

  /** Replace the whole replicated state (sends a snapshot). */
  setState(state: Record<string, unknown>): void {
    this.state = { ...state };
    this.stateRev++;
    this.broadcast({ t: 'state', rev: this.stateRev, state: this.state }, CTRL_CHANNEL, 'reliable-ordered');
    this.emitter.emit('stateChanged', { rev: this.stateRev, state: this.state });
  }

  /** Shallow-merge a patch into the replicated state (sends a delta). */
  patchState(patch: Record<string, unknown>): void {
    this.state = { ...this.state, ...patch };
    this.stateRev++;
    this.broadcast(
      { t: 'state-delta', rev: this.stateRev, patch },
      CTRL_CHANNEL,
      'reliable-ordered',
    );
    this.emitter.emit('stateChanged', { rev: this.stateRev, state: this.state });
  }

  getState(): Record<string, unknown> {
    return this.state;
  }

  /**
   * Host-originated ordered event (e.g. a game signal to all clients).
   * Does NOT fire the host's own `'event'` listener — the host originated it and
   * already knows. (Re-emitting would let an `on('event')` handler that calls
   * `broadcastEvent` recurse infinitely.)
   */
  broadcastEvent(channel: ChannelId, payload: unknown, stamp: Millis = this.clock.now()): void {
    const qos = this.qosOf(channel);
    const order = this.orderCounter++;
    const bc: EventBroadcastMsg = {
      t: 'evt',
      from: HOST_SENDER,
      channel,
      seq: order,
      stamp,
      order,
      payload,
    };
    this.broadcast(bc, channel, qos);
  }

  roster(): PlayerInfo[] {
    return [...this.players.values()].map((p) => ({ ...p.info }));
  }

  playerCount(): number {
    return this.players.size;
  }

  /** A clock in the session/host timeframe — the reference all clients sync to. */
  now(): Millis {
    return this.clock.now();
  }

  close(): void {
    for (const u of this.subs) u();
    this.emitter.clear();
    this.transport.close();
  }

  // --- helpers ---------------------------------------------------------------

  private qosOf(channel: ChannelId): Qos {
    return this.channels.get(channel)?.qos ?? 'reliable-ordered';
  }

  private isStale(pid: PlayerId, channel: ChannelId, seq: number): boolean {
    const key = `${pid}:${channel}`;
    const last = this.lastSeq.get(key);
    if (last !== undefined && seq <= last) return true;
    this.lastSeq.set(key, seq);
    return false;
  }

  private sendTo(peer: PeerId, msg: WireMessage): void {
    this.transport.send(peer, CTRL_CHANNEL, 'reliable-ordered', this.codec.encode(msg));
  }

  private broadcast(msg: WireMessage, channel: ChannelId, qos: Qos, exceptPeer?: PeerId): void {
    const bytes = this.codec.encode(msg);
    for (const peer of this.transport.peers()) {
      if (peer === exceptPeer) continue;
      this.transport.send(peer, channel, qos, bytes);
    }
  }

  private broadcastRoster(): void {
    this.broadcast({ t: 'roster', roster: this.roster() }, CTRL_CHANNEL, 'reliable-ordered');
  }
}

export function createHost(opts: HostOptions): Host {
  return new Host(opts);
}
