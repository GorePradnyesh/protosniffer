/**
 * End-to-end smoke test of the real WebSocket stack on one machine:
 * boots the Drawing Party host in-process, connects two real WS clients, and
 * drives connect -> clock-sync -> reliable stroke -> fair buzzer round.
 *
 * Run: npx tsx e2e/smoke.ts
 */
import '../apps/drawing-party/server'; // boots host on :8080 (top-level await completes first)
import { joinSession } from '@protosniffer/core';
import type { Client } from '@protosniffer/core';
import { WebSocketClientTransport } from '@protosniffer/transport-ws/client';
import { CH, GAME } from '../apps/drawing-party/src/shared';

const WS = process.env.WS_URL ?? 'ws://localhost:8080/ws';

function mk(name: string): Client {
  return joinSession({
    game: GAME,
    transport: new WebSocketClientTransport({ url: WS }),
    identity: { name, color: '#f00' },
  });
}

function once<T>(register: (cb: (v: T) => void) => void, label: string, ms = 5000): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const to = setTimeout(() => reject(new Error(`timeout waiting for ${label}`)), ms);
    register((v) => {
      clearTimeout(to);
      resolve(v);
    });
  });
}

function fail(msg: string): never {
  console.error('SMOKE FAIL:', msg);
  process.exit(1);
}

try {
  const a = mk('Alice');
  const b = mk('Bob');

  await Promise.all([
    once<null>((cb) => a.on('connected', () => cb(null)), 'A connected'),
    once<null>((cb) => b.on('connected', () => cb(null)), 'B connected'),
  ]);
  await Promise.all([a.clockReady, b.clockReady]);
  console.log(
    `  ✓ both connected + clock-synced (A offset=${a.clockOffset.toFixed(2)}ms rtt=${a.clockRtt.toFixed(2)}ms)`,
  );

  // Reliable stroke A -> B
  const strokeAtB = once<{ from: string }>(
    (cb) => b.on('event', (e) => { if (e.channel === CH.STROKE) cb(e); }),
    'stroke at B',
  );
  a.send(CH.STROKE, { x0: 0, y0: 0, x1: 0.5, y1: 0.5, color: '#000', w: 3 });
  const s = await strokeAtB;
  if (s.from !== a.playerId) fail(`stroke 'from' mismatch: ${s.from} !== ${a.playerId}`);
  console.log('  ✓ reliable stroke delivered A -> B');

  // Control "clear" must reach B and must NOT crash the host (regression: the
  // old glue re-broadcast it into the host's own listener and stack-overflowed).
  const clearAtB = once<boolean>(
    (cb) =>
      b.on('event', (e) => {
        if (e.channel === CH.CONTROL && (e.payload as { type?: string }).type === 'clear') cb(true);
      }),
    'clear at B',
  );
  a.send(CH.CONTROL, { type: 'clear' });
  await clearAtB;
  console.log('  ✓ control "clear" relayed A -> B (host stayed up)');

  // Fair buzzer round
  a.on('buzzerOpen', ({ roundId }) => a.buzz(roundId));
  b.on('buzzerOpen', ({ roundId }) => b.buzz(roundId));
  const resolved = once<{ ranking: unknown[] }>(
    (cb) => a.on('buzzerResolved', (r) => cb(r)),
    'buzzerResolved',
  );
  a.send(CH.CONTROL, { type: 'open-round', fairnessWindowMs: 80 });
  const r = await resolved;
  if (r.ranking.length !== 2) fail(`expected 2 ranked players, got ${r.ranking.length}`);
  console.log(`  ✓ buzzer round resolved with ${r.ranking.length} players`);

  console.log('SMOKE PASS');
  process.exit(0);
} catch (err) {
  fail(err instanceof Error ? err.message : String(err));
}
