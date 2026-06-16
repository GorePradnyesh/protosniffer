import type {
  ChannelId,
  IncomingMessage,
  PeerId,
  Qos,
  Transport,
  Unsubscribe,
} from '@protosniffer/core';
import { toBytes } from './bytes';

const HOST_PEER: PeerId = 'host';

export interface WebSocketClientOptions {
  url: string;
  /** Provide a WebSocket implementation if there is no global one. */
  WebSocketImpl?: typeof WebSocket;
}

/**
 * Client-side WebSocket transport. Uses the global `WebSocket` (browsers and
 * Node 21+). The single peer is the host. `channel`/`qos` are ignored on the
 * wire — WebSocket is one reliable, ordered lane; the core enforces sequencing.
 */
export class WebSocketClientTransport implements Transport {
  private readonly ws: WebSocket;
  private connected = false;
  private readonly connectCbs = new Set<(p: PeerId) => void>();
  private readonly disconnectCbs = new Set<(p: PeerId) => void>();
  private readonly messageCbs = new Set<(m: IncomingMessage) => void>();

  constructor(opts: WebSocketClientOptions) {
    const Impl = opts.WebSocketImpl ?? (globalThis as { WebSocket?: typeof WebSocket }).WebSocket;
    if (!Impl) throw new Error('No WebSocket implementation available in this environment');
    this.ws = new Impl(opts.url);
    this.ws.binaryType = 'arraybuffer';
    this.ws.onopen = () => {
      this.connected = true;
      for (const cb of [...this.connectCbs]) cb(HOST_PEER);
    };
    this.ws.onclose = () => {
      if (!this.connected) return;
      this.connected = false;
      for (const cb of [...this.disconnectCbs]) cb(HOST_PEER);
    };
    this.ws.onmessage = (ev: MessageEvent) => {
      const data = toBytes(ev.data);
      if (!data) return;
      const msg: IncomingMessage = {
        peer: HOST_PEER,
        channel: '',
        qos: 'reliable-ordered',
        data,
      };
      for (const cb of [...this.messageCbs]) cb(msg);
    };
  }

  send(_peer: PeerId, _channel: ChannelId, _qos: Qos, data: Uint8Array): void {
    if (this.ws.readyState === this.ws.OPEN) this.ws.send(data);
  }
  peers(): PeerId[] {
    return this.connected ? [HOST_PEER] : [];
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
    try {
      this.ws.close();
    } catch {
      // ignore
    }
    this.connectCbs.clear();
    this.disconnectCbs.clear();
    this.messageCbs.clear();
  }
}
