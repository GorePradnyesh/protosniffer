import type {
  ChannelId,
  IncomingMessage,
  Millis,
  PeerId,
  Qos,
  Scheduler,
  Transport,
  Unsubscribe,
} from '@protosniffer/core';

/**
 * Models a one-way network link. `latency`/`drop` receive a RNG so behaviour is
 * reproducible when driven by a seeded generator.
 */
export interface LinkModel {
  /** One-way delay in ms for a packet. */
  latency(rng: () => number): Millis;
  /** Whether to drop a packet. Only consulted for `unreliable-sequenced`. */
  drop(qos: Qos, rng: () => number): boolean;
}

export const perfectLink: LinkModel = {
  latency: () => 0,
  drop: () => false,
};

export interface LinkOptions {
  latencyMs?: number;
  jitterMs?: number;
  /** Drop probability (0..1) for unreliable packets. */
  lossProb?: number;
}

/** Build a link with fixed latency + symmetric jitter + optional loss. */
export function makeLink(opts: LinkOptions): LinkModel {
  const base = opts.latencyMs ?? 0;
  const jitter = opts.jitterMs ?? 0;
  const loss = opts.lossProb ?? 0;
  return {
    latency: (rng) => Math.max(0, base + (jitter > 0 ? (rng() * 2 - 1) * jitter : 0)),
    drop: (_qos, rng) => loss > 0 && rng() < loss,
  };
}

type Outbound = (peer: PeerId, channel: ChannelId, qos: Qos, data: Uint8Array) => void;

/** A Transport endpoint whose delivery is driven by the owning MemoryNetwork. */
class Endpoint implements Transport {
  private readonly peerSet = new Set<PeerId>();
  private readonly connectCbs = new Set<(p: PeerId) => void>();
  private readonly disconnectCbs = new Set<(p: PeerId) => void>();
  private readonly messageCbs = new Set<(m: IncomingMessage) => void>();

  constructor(private readonly outbound: Outbound) {}

  send(peer: PeerId, channel: ChannelId, qos: Qos, data: Uint8Array): void {
    this.outbound(peer, channel, qos, data);
  }
  peers(): PeerId[] {
    return [...this.peerSet];
  }
  onConnect(cb: (p: PeerId) => void): Unsubscribe {
    this.connectCbs.add(cb);
    return () => this.connectCbs.delete(cb);
  }
  onDisconnect(cb: (p: PeerId) => void): Unsubscribe {
    this.disconnectCbs.add(cb);
    return () => this.disconnectCbs.delete(cb);
  }
  onMessage(cb: (m: IncomingMessage) => void): Unsubscribe {
    this.messageCbs.add(cb);
    return () => this.messageCbs.delete(cb);
  }
  close(): void {
    this.connectCbs.clear();
    this.disconnectCbs.clear();
    this.messageCbs.clear();
    this.peerSet.clear();
  }

  /** @internal */
  _connect(peer: PeerId): void {
    this.peerSet.add(peer);
    for (const cb of [...this.connectCbs]) cb(peer);
  }
  /** @internal */
  _disconnect(peer: PeerId): void {
    this.peerSet.delete(peer);
    for (const cb of [...this.disconnectCbs]) cb(peer);
  }
  /** @internal */
  _message(m: IncomingMessage): void {
    for (const cb of [...this.messageCbs]) cb(m);
  }
}

export interface MemoryNetworkOptions {
  /** Drives delivery delays. Use the sim scheduler for deterministic tests. */
  scheduler: Scheduler;
  /** Default per-client link. */
  link?: LinkModel;
  /** RNG for latency jitter and loss (default Math.random). */
  rng?: () => number;
}

/**
 * An in-memory star network: one server endpoint and N client endpoints, with
 * per-client link models. Used by the deterministic sim and unit tests so the
 * full protocol runs in one process with no sockets.
 */
export class MemoryNetwork {
  readonly server: Endpoint;
  private readonly clients = new Map<PeerId, { endpoint: Endpoint; link: LinkModel }>();
  private readonly scheduler: Scheduler;
  private readonly defaultLink: LinkModel;
  private readonly rng: () => number;
  private counter = 0;

  constructor(opts: MemoryNetworkOptions) {
    this.scheduler = opts.scheduler;
    this.defaultLink = opts.link ?? perfectLink;
    this.rng = opts.rng ?? Math.random;
    this.server = new Endpoint((peer, channel, qos, data) =>
      this.deliverToClient(peer, channel, qos, data),
    );
  }

  /** The host-side transport. */
  get serverTransport(): Transport {
    return this.server;
  }

  /** Add a client; returns its transport and notifies the server of a connect. */
  connectClient(link?: LinkModel): Transport {
    const peerId = `peer_${++this.counter}`;
    const endpoint = new Endpoint((_peer, channel, qos, data) =>
      this.deliverToServer(peerId, channel, qos, data),
    );
    this.clients.set(peerId, { endpoint, link: link ?? this.defaultLink });
    this.scheduler.setTimeout(() => {
      this.server._connect(peerId);
      endpoint._connect('host');
    }, 0);
    return endpoint;
  }

  disconnectClient(peerId: PeerId): void {
    const c = this.clients.get(peerId);
    if (!c) return;
    this.clients.delete(peerId);
    this.scheduler.setTimeout(() => {
      this.server._disconnect(peerId);
      c.endpoint._disconnect('host');
    }, 0);
  }

  private deliverToServer(from: PeerId, channel: ChannelId, qos: Qos, data: Uint8Array): void {
    const c = this.clients.get(from);
    if (!c) return;
    if (qos === 'unreliable-sequenced' && c.link.drop(qos, this.rng)) return;
    this.scheduler.setTimeout(
      () => this.server._message({ peer: from, channel, qos, data }),
      c.link.latency(this.rng),
    );
  }

  private deliverToClient(to: PeerId, channel: ChannelId, qos: Qos, data: Uint8Array): void {
    const c = this.clients.get(to);
    if (!c) return;
    if (qos === 'unreliable-sequenced' && c.link.drop(qos, this.rng)) return;
    this.scheduler.setTimeout(
      () => c.endpoint._message({ peer: 'host', channel, qos, data }),
      c.link.latency(this.rng),
    );
  }
}
