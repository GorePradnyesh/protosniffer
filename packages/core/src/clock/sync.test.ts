import { describe, expect, it } from 'vitest';
import { ClockSync } from '@protosniffer/core';

// Probe inputs for a known scenario: symmetric one-way delay `d`, host clock
// ahead of the client by `offset`.
//   t0 = 0, t1 = d + offset, t2 = t1, t3 = t1 - offset + d
function probe(d: number, offset: number): [number, number, number, number] {
  const t0 = 0;
  const t1 = d + offset;
  const t2 = t1;
  const t3 = t1 - offset + d;
  return [t0, t1, t2, t3];
}

describe('ClockSync', () => {
  it('recovers offset and RTT from a symmetric probe', () => {
    const sync = new ClockSync({ now: () => 0 });
    const [t0, t1, t2, t3] = probe(50, 1000);
    const sample = sync.addSample(t0, t1, t2, t3);
    expect(sample.offset).toBeCloseTo(1000, 6);
    expect(sample.rtt).toBeCloseTo(100, 6); // 2 * one-way delay
  });

  it('selects the minimum-RTT sample (least jitter)', () => {
    const sync = new ClockSync({ now: () => 0 });
    sync.addSample(...probe(50, 1000)); // rtt 100, offset 1000
    sync.addSample(...probe(150, 1200)); // rtt 300, offset 1200 (noisy) -> ignored
    expect(sync.offset).toBeCloseTo(1000, 6);
    expect(sync.rtt).toBeCloseTo(100, 6);

    sync.addSample(...probe(25, 990)); // rtt 50, offset 990 -> new best
    expect(sync.offset).toBeCloseTo(990, 6);
    expect(sync.rtt).toBeCloseTo(50, 6);
  });

  it('maps local time into the session timeframe', () => {
    const sync = new ClockSync({ now: () => 500 });
    sync.addSample(...probe(25, 990));
    expect(sync.sessionTime()).toBeCloseTo(1490, 6); // 500 + 990
    expect(sync.sessionTime(0)).toBeCloseTo(990, 6);
  });

  it('is not ready before any sample and reports zero offset', () => {
    const sync = new ClockSync({ now: () => 0 });
    expect(sync.ready).toBe(false);
    expect(sync.offset).toBe(0);
  });
});
