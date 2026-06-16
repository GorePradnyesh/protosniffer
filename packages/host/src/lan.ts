import { networkInterfaces } from 'node:os';

/** First non-internal IPv4 address, used to build a LAN-reachable join URL. */
export function lanAddress(): string | null {
  const ifaces = networkInterfaces();
  for (const name of Object.keys(ifaces)) {
    for (const ni of ifaces[name] ?? []) {
      // Node reports family as 'IPv4' (string) on current versions.
      if ((ni.family === 'IPv4' || (ni.family as unknown) === 4) && !ni.internal) {
        return ni.address;
      }
    }
  }
  return null;
}
