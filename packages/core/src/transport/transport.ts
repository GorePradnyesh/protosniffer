import type { ChannelId, Qos } from '../protocol/types';

/** Transport-level connection id. On a client there is one peer: the host. */
export type PeerId = string;
export type Unsubscribe = () => void;

export interface IncomingMessage {
  /** Who sent it (on the host: a client peer; on a client: the host). */
  peer: PeerId;
  channel: ChannelId;
  qos: Qos;
  data: Uint8Array;
}

/**
 * The pluggable network seam. The core protocol speaks only this interface, so
 * the same session logic runs over WebSocket, an in-memory simulated link, or
 * (later) WebRTC/WebTransport with no changes.
 *
 * A transport is connection-oriented and byte-oriented. `channel`/`qos` are
 * hints that multi-lane transports may use for routing; single-lane transports
 * (WebSocket) ignore them and the core enforces sequencing in software.
 */
export interface Transport {
  send(peer: PeerId, channel: ChannelId, qos: Qos, data: Uint8Array): void;
  /** Currently-connected peers. */
  peers(): PeerId[];
  onConnect(cb: (peer: PeerId) => void): Unsubscribe;
  onDisconnect(cb: (peer: PeerId) => void): Unsubscribe;
  onMessage(cb: (msg: IncomingMessage) => void): Unsubscribe;
  close(): void;
}
