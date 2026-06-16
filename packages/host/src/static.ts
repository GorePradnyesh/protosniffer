import { createReadStream, promises as fs } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, resolve } from 'node:path';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
};

async function safeStat(p: string) {
  try {
    return await fs.stat(p);
  } catch {
    return null;
  }
}

/**
 * Minimal static file server with SPA fallback (unknown routes -> index.html).
 * Guards against path traversal. No framework dependency.
 */
export function createStaticHandler(rootDir: string) {
  const root = resolve(rootDir);
  return async function serve(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
    const urlPath = decodeURIComponent((req.url ?? '/').split('?')[0] ?? '/');
    let filePath = resolve(join(root, normalize(urlPath)));
    if (filePath !== root && !filePath.startsWith(root + '/')) {
      res.writeHead(403);
      res.end('Forbidden');
      return true;
    }
    let stat = await safeStat(filePath);
    if (stat?.isDirectory()) {
      filePath = join(filePath, 'index.html');
      stat = await safeStat(filePath);
    }
    if (!stat) {
      filePath = join(root, 'index.html'); // SPA fallback
      stat = await safeStat(filePath);
      if (!stat) return false;
    }
    res.writeHead(200, {
      'content-type': MIME[extname(filePath)] ?? 'application/octet-stream',
      'content-length': stat.size,
    });
    createReadStream(filePath).pipe(res);
    return true;
  };
}
