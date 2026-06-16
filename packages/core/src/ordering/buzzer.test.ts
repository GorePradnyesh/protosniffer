import { describe, expect, it } from 'vitest';
import type { BuzzerResultEntry, Cancel, Scheduler } from '@protosniffer/core';
import { BuzzerRound } from '@protosniffer/core';

/** A scheduler whose single pending timeout can be fired on demand. */
function controllableScheduler(): { scheduler: Scheduler; fire: () => void } {
  let pending: (() => void) | null = null;
  const scheduler: Scheduler = {
    setTimeout(fn: () => void): Cancel {
      pending = fn;
      return () => {
        pending = null;
      };
    },
    setInterval(): Cancel {
      return () => {};
    },
  };
  return {
    scheduler,
    fire: () => {
      const fn = pending;
      pending = null;
      fn?.();
    },
  };
}

const clock = { now: () => 0 };

describe('BuzzerRound', () => {
  it('ranks by source timestamp (earliest first) with correct offsets', () => {
    const { scheduler, fire } = controllableScheduler();
    let ranking: BuzzerResultEntry[] = [];
    const round = new BuzzerRound({
      roundId: 'r1',
      fairnessWindowMs: 50,
      clock,
      scheduler,
      onResolved: (r) => {
        ranking = r;
      },
    });

    round.addBuzz('A', 100);
    round.addBuzz('B', 50);
    round.addBuzz('C', 75);
    fire();

    expect(ranking.map((e) => e.playerId)).toEqual(['B', 'C', 'A']);
    expect(ranking.map((e) => e.rank)).toEqual([1, 2, 3]);
    expect(ranking.map((e) => e.offsetMs)).toEqual([0, 25, 50]);
  });

  it('keeps the earliest stamp per player', () => {
    const { scheduler, fire } = controllableScheduler();
    let ranking: BuzzerResultEntry[] = [];
    const round = new BuzzerRound({
      roundId: 'r1',
      fairnessWindowMs: 50,
      clock,
      scheduler,
      onResolved: (r) => {
        ranking = r;
      },
    });

    round.addBuzz('A', 100);
    expect(round.addBuzz('A', 50)).toBe(true); // earlier -> replaces
    expect(round.addBuzz('A', 80)).toBe(false); // later -> ignored
    fire();

    expect(ranking).toHaveLength(1);
    expect(ranking[0]?.stamp).toBe(50);
  });

  it('breaks exact ties deterministically and ignores buzzes after resolution', () => {
    const make = () => {
      const { scheduler, fire } = controllableScheduler();
      let ranking: BuzzerResultEntry[] = [];
      const round = new BuzzerRound({
        roundId: 'r',
        fairnessWindowMs: 10,
        clock,
        scheduler,
        onResolved: (r) => {
          ranking = r;
        },
      });
      round.addBuzz('alice', 1000);
      round.addBuzz('bob', 1000);
      fire();
      // Buzz after resolution must be rejected.
      expect(round.addBuzz('carol', 999)).toBe(false);
      return ranking.map((e) => e.playerId);
    };
    const first = make();
    const second = make();
    expect(first).toHaveLength(2);
    expect(first).toEqual(second); // reproducible tie-break
  });
});
