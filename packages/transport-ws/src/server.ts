import type { Server as HttpServer } from 'node:http';
import { WebSocketServer } from 'ws';
import type { WebSocket as WsSocket } from 'ws';
import type {
  ChannelId,
  IncomingMessage,
  PeerId,
  Qos,
  Transport,
  Unsubscribe,
} from '@protosniffer/core';
import { randomId } from '@protosniffer/core';
import { toBytes } from './bytes';

export interface WebSocketServerOptions {
  /** Standalone: open a server on this port. */
  port?: number;
  /** Or attach to an existing HTTP server (share a port with the static app). */
  server?: HttpServer;
  /** Restrict upgrades to this path (e.g. "/ws"). */
  path?: string;
  /** Or bring your own server instance. */
  wss?: WebSocketServer;
}

/** Node-side WebSocket transport: one peer per accepted connection. */
export class WebSocketServerTransport implements Transport {
  readonly wss: WebSocketServer;
  private readonly sockets = new Map<PeerId, WsSocket>();
  private readonly connectCbs = new Set<(p: PeerId) => void>();
  private readonly disconnectCbs = new Set<(p: PeerId) => void>();
  private readonly messageCbs = new Set<(m: IncomingMessage) => void>();

  constructor(opts: WebSocketServerOptions = {}) {
    if (opts.wss) {
      this.wss = opts.wss;
    } else if (opts.server) {
      this.wss = new WebSocketServer({ server: opts.server, path: opts.path });
    } else {
      this.wss = new WebSocketServer({ port: opts.port ?? 0, path: opts.path });
    }
    this.wss.on('connection', (ws: WsSocket) => this.onConnection(ws));
  }

  private onConnection(ws: WsSocket): void {
    const peer = randomId('c_');
    this.sockets.set(peer, ws);
    ws.on('message', (data: unknown) => {
      const bytes = toBytes(data);
      if (!bytes) return;
      const msg: IncomingMessage = { peer, channel: '', qos: 'reliable-ordered', data: bytes };
      for (const cb of [...this.messageCbs]) cb(msg);
    });
    ws.on('close', () => {
      if (!this.sockets.delete(peer)) return;
      for (const cb of [...this.disconnectCbs]) cb(peer);
    });
    ws.on('error', () => {
      // 'close' will follow.
    });
    for (const cb of [...this.connectCbs]) cb(peer);
  }

  send(peer: PeerId, _channel: ChannelId, _qos: Qos, data: Uint8Array): void {
    const ws = this.sockets.get(peer);
    if (ws && ws.readyState === ws.OPEN) ws.send(data);
  }
  peers(): PeerId[] {
    return [...this.sockets.keys()];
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
    for (const ws of this.sockets.values()) {
      try {
        ws.close();
      } catch {
        // ignore
      }
    }
    this.sockets.clear();
    this.wss.close();
    this.connectCbs.clear();
    this.disconnectCbs.clear();
    this.messageCbs.clear();
  }
}
