import type { Cancel, Clock, Millis, Scheduler } from '../clock/clock';
import { systemClock, systemScheduler } from '../clock/clock';
import { ClockSync } from '../clock/sync';
import type { Codec } from '../protocol/codec';
import { jsonCodec } from '../protocol/codec';
import type { BuzzerResultEntry, EventMsg, WireMessage } from '../protocol/messages';
import type {
  ChannelDef,
  ChannelId,
  Identity,
  PlayerId,
  PlayerInfo,
  Qos,
  RoundId,
} from '../protocol/types';
import { CTRL_CHANNEL } from '../protocol/types';
import type { IncomingMessage, PeerId, Transport, Unsubscribe } from '../transport/transport';
import { Emitter } from '../util/emitter';

export interface ClientEvent {
  from: PlayerId;
  channel: ChannelId;
  seq: number;
  stamp: Millis;
  order: number;
  payload: unknown;
}

export interface ClientEvents extends Record<string, unknown> {
  connected: { playerId: PlayerId };
  rejected: { reason: string };
  disconnected: undefined;
  roster: PlayerInfo[];
  state: { rev: number; state: unknown };
  event: ClientEvent;
  buzzerOpen: { roundId: RoundId; fairnessWindowMs: Millis };
  buzzerResolved: { roundId: RoundId; ranking: BuzzerResultEntry[] };
  clockSynced: { offset: Millis; rtt: Millis };
}

export interface ClientSyncOptions {
  /** Initial burst of probes for fast convergence. */
  burst?: number;
  burstSpacingMs?: number;
  /** Steady-state re-sync interval to track drift. */
  resyncIntervalMs?: number;
}

export interface ClientOptions {
  game: { name: string; protocolVersion: number };
  transport: Transport;
  identity: Identity;
  clock?: Clock;
  scheduler?: Scheduler;
  codec?: Codec;
  sync?: ClientSyncOptions;
}

/**
 * A participant. Connects to the host, synchronizes its clock, sends stamped
 * events on QoS channels, and receives ordered events + replicated state.
 */
export class Client {
  playerId: PlayerId | null = null;
  readonly clockReady: Promise<void>;

  private readonly emitter = new Emitter<ClientEvents>();
  private readonly transport: Transport;
  private readonly clock: Clock;
  private readonly scheduler: Scheduler;
  private readonly codec: Codec;
  private readonly game: { name: string; protocolVersion: number };
  private readonly identity: Identity;
  private readonly syncOpts: Required<ClientSyncOptions>;
  private readonly sync: ClockSync;

  private hostPeer: PeerId | null = null;
  private readonly channels = new Map<ChannelId, ChannelDef>();
  private readonly seqCounters = new Map<ChannelId, number>();
  private readonly lastSeq = new Map<string, number>(); // `${from}:${channel}`
  private reqId = 0;
  private state: unknown = null;
  private stateRev = 0;

  private readonly subs: Unsubscribe[] = [];
  private syncTimers: Cancel[] = [];
  private resolveClockReady!: () => void;

  constructor(opts: ClientOptions) {
    this.transport = opts.transport;
    this.clock = opts.clock ?? systemClock;
    this.scheduler = opts.scheduler ?? systemScheduler;
    this.codec = opts.codec ?? jsonCodec;
    this.game = opts.game;
    this.identity = opts.identity;
    this.syncOpts = {
      burst: opts.sync?.burst ?? 5,
      burstSpacingMs: opts.sync?.burstSpacingMs ?? 80,
      resyncIntervalMs: opts.sync?.resyncIntervalMs ?? 3000,
    };
    this.sync = new ClockSync(this.clock);
    this.clockReady = new Promise((res) => {
      this.resolveClockReady = res;
    });

    this.subs.push(this.transport.onConnect((peer) => this.onConnect(peer)));
    this.subs.push(this.transport.onDisconnect(() => this.onDisconnect()));
    this.subs.push(this.transport.onMessage((msg) => this.onMessage(msg)));
  }

  on<K extends keyof ClientEvents>(event: K, fn: (p: ClientEvents[K]) => void): Unsubscribe {
    return this.emitter.on(event, fn);
  }

  // --- inbound ---------------------------------------------------------------

  private onConnect(peer: PeerId): void {
    this.hostPeer = peer;
    this.sendCtrl({
      t: 'hello',
      protocolVersion: this.game.protocolVersion,
      game: this.game.name,
      identity: this.identity,
    });
  }

  private onMessage(incoming: IncomingMessage): void {
    const t3 = this.clock.now();
    let msg: WireMessage;
    try {
      msg = this.codec.decode(incoming.data);
    } catch {
      return;
    }
    switch (msg.t) {
      case 'welcome':
        this.playerId = msg.playerId;
        this.channels.clear();
        for (const def of msg.channels) this.channels.set(def.id, def);
        this.state = msg.state;
        this.stateRev = msg.stateRev;
        this.emitter.emit('connected', { playerId: msg.playerId });
        this.emitter.emit('roster', msg.roster);
        this.emitter.emit('state', { rev: msg.stateRev, state: msg.state });
        this.startClockSync();
        break;
      case 'reject':
        this.emitter.emit('rejected', { reason: msg.reason });
        break;
      case 'time-resp':
        this.sync.addSample(msg.t0, msg.t1, msg.t2, t3);
        this.emitter.emit('clockSynced', { offset: this.sync.offset, rtt: this.sync.rtt });
        this.resolveClockReady();
        break;
      case 'roster':
        this.emitter.emit('roster', msg.roster);
        break;
      case 'state':
        this.state = msg.state;
        this.stateRev = msg.rev;
        this.emitter.emit('state', { rev: msg.rev, state: msg.state });
        break;
      case 'state-delta':
        this.applyDelta(msg.rev, msg.patch);
        break;
      case 'evt':
        this.handleEvt(msg.from, msg.channel, msg.seq, msg.stamp, msg.order, msg.payload);
        break;
      case 'buzz-open':
        this.emitter.emit('buzzerOpen', {
          roundId: msg.roundId,
          fairnessWindowMs: msg.fairnessWindowMs,
        });
        break;
      case 'buzz-resolved':
        this.emitter.emit('buzzerResolved', { roundId: msg.roundId, ranking: msg.ranking });
        break;
      default:
        break;
    }
  }

  private startClockSync(): void {
    this.clearSyncTimers();
    let n = 0;
    const fire = (): void => {
      this.sendTimeReq();
      n++;
      if (n < this.syncOpts.burst) {
        this.syncTimers.push(this.scheduler.setTimeout(fire, this.syncOpts.burstSpacingMs));
      }
    };
    fire();
    this.syncTimers.push(
      this.scheduler.setInterval(() => this.sendTimeReq(), this.syncOpts.resyncIntervalMs),
    );
  }

  private sendTimeReq(): void {
    this.sendCtrl({ t: 'time-req', id: this.reqId++, t0: this.clock.now() });
  }

  private applyDelta(rev: number, patch: Record<string, unknown>): void {
    const base = typeof this.state === 'object' && this.state !== null ? this.state : {};
    this.state = { ...(base as Record<string, unknown>), ...patch };
    this.stateRev = rev;
    this.emitter.emit('state', { rev, state: this.state });
  }

  private handleEvt(
    from: PlayerId,
    channel: ChannelId,
    seq: number,
    stamp: Millis,
    order: number,
    payload: unknown,
  ): void {
    if (this.qosOf(channel) === 'unreliable-sequenced') {
      const key = `${from}:${channel}`;
      const last = this.lastSeq.get(key);
      if (last !== undefined && seq <= last) return; // stale; latest-wins
      this.lastSeq.set(key, seq);
    }
    this.emitter.emit('event', { from, channel, seq, stamp, order, payload });
  }

  // --- public API ------------------------------------------------------------

  /** Current time in the shared session/host timeframe. */
  now(): Millis {
    return this.sync.sessionTime();
  }

  get clockOffset(): Millis {
    return this.sync.offset;
  }

  get clockRtt(): Millis {
    return this.sync.rtt;
  }

  isClockReady(): boolean {
    return this.sync.ready;
  }

  /** Send an application event on a channel. Stamped with synced session time. */
  send(channel: ChannelId, payload: unknown): void {
    if (!this.hostPeer) return;
    const seq = (this.seqCounters.get(channel) ?? 0) + 1;
    this.seqCounters.set(channel, seq);
    const msg: EventMsg = { t: 'event', channel, seq, stamp: this.now(), payload };
    this.transport.send(this.hostPeer, channel, this.qosOf(channel), this.codec.encode(msg));
  }

  /** Press the buzzer for a round; stamped at the source for fair resolution. */
  buzz(roundId: RoundId): void {
    this.sendCtrl({ t: 'buzz', roundId, stamp: this.now() });
  }

  setReady(ready: boolean): void {
    this.sendCtrl({ t: 'ready', ready });
  }

  getState(): unknown {
    return this.state;
  }

  close(): void {
    for (const u of this.subs) u();
    this.clearSyncTimers();
    this.emitter.clear();
    this.transport.close();
  }

  // --- helpers ---------------------------------------------------------------

  private qosOf(channel: ChannelId): Qos {
    return this.channels.get(channel)?.qos ?? 'reliable-ordered';
  }

  private sendCtrl(msg: WireMessage): void {
    if (!this.hostPeer) return;
    this.transport.send(this.hostPeer, CTRL_CHANNEL, 'reliable-ordered', this.codec.encode(msg));
  }

  private clearSyncTimers(): void {
    for (const c of this.syncTimers) c();
    this.syncTimers = [];
  }

  private onDisconnect(): void {
    this.hostPeer = null;
    this.clearSyncTimers();
    this.emitter.emit('disconnected', undefined);
  }
}

export function joinSession(opts: ClientOptions): Client {
  return new Client(opts);
}
