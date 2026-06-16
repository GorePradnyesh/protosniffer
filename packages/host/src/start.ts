import { createServer } from 'node:http';
import type { ChannelDef, Host } from '@protosniffer/core';
import { createHost, makeRoomCode } from '@protosniffer/core';
import { WebSocketServerTransport } from '@protosniffer/transport-ws/server';
import { lanAddress } from './lan';
import { createStaticHandler } from './static';

export interface StartHostOptions {
  game: { name: string; protocolVersion: number };
  channels: ChannelDef[];
  initialState?: Record<string, unknown>;
  /** HTTP + WS port (default 8080). */
  port?: number;
  /** Directory of built client assets to serve (optional). */
  staticDir?: string;
  maxPlayers?: number;
  roomCode?: string;
  /** WebSocket upgrade path (default "/ws"). */
  wsPath?: string;
  /** Attach game glue to the core Host once it exists. */
  onHost?: (host: Host) => void;
  quiet?: boolean;
}

export interface RunningHost {
  host: Host;
  port: number;
  lanUrl: string;
  localUrl: string;
  roomCode: string;
  close(): Promise<void>;
}

/**
 * Stand up a complete host: an HTTP server (static client + `/info`), a
 * WebSocket transport on the same port, and a core Host wired together. Prints
 * the LAN join URL + room code so phones on the same WiFi can join.
 */
export async function startHost(opts: StartHostOptions): Promise<RunningHost> {
  const port = opts.port ?? 8080;
  const wsPath = opts.wsPath ?? '/ws';
  const roomCode = opts.roomCode ?? makeRoomCode();
  const lan = lanAddress();
  const lanUrl = `http://${lan ?? 'localhost'}:${port}`;
  const localUrl = `http://localhost:${port}`;
  const serveStatic = opts.staticDir ? createStaticHandler(opts.staticDir) : null;

  const httpServer = createServer((req, res) => {
    const url = (req.url ?? '/').split('?')[0];
    if (url === '/info') {
      res.writeHead(200, {
        'content-type': 'application/json',
        'access-control-allow-origin': '*',
      });
      res.end(JSON.stringify({ roomCode, lanUrl, localUrl, wsPath }));
      return;
    }
    if (serveStatic) {
      serveStatic(req, res)
        .then((handled) => {
          if (!handled) {
            res.writeHead(404);
            res.end('Not found (client not built — run `npm run build:app`)');
          }
        })
        .catch(() => {
          res.writeHead(500);
          res.end('Internal error');
        });
      return;
    }
    res.writeHead(404);
    res.end('Not found');
  });

  const transport = new WebSocketServerTransport({ server: httpServer, path: wsPath });
  const host = createHost({
    game: opts.game,
    transport,
    channels: opts.channels,
    initialState: opts.initialState,
    maxPlayers: opts.maxPlayers,
    roomCode,
  });

  await new Promise<void>((res) => httpServer.listen(port, res));
  opts.onHost?.(host);

  if (!opts.quiet) {
    // eslint-disable-next-line no-console
    console.log(
      [
        '',
        `  protoSniffer host "${opts.game.name}" is ready`,
        `  ────────────────────────────────────────────`,
        `  Room code : ${roomCode}`,
        `  Local     : ${localUrl}`,
        `  LAN       : ${lanUrl}   <- open on phones on the same WiFi`,
        `  WS path   : ${wsPath}`,
        '',
      ].join('\n'),
    );
  }

  return {
    host,
    port,
    lanUrl,
    localUrl,
    roomCode,
    close: () =>
      new Promise<void>((resolve) => {
        host.close();
        httpServer.close(() => resolve());
      }),
  };
}
