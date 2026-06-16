import type { Cancel, Clock, Millis, Scheduler } from '@protosniffer/core';

interface Task {
  time: Millis;
  seq: number;
  fn: () => void;
  canceled: boolean;
}

/**
 * Deterministic virtual-time runtime. Holds an ordered queue of scheduled tasks
 * and a virtual clock; `advance()` executes due tasks in (time, insertion)
 * order. No wall-clock, no real timers — the whole protocol becomes a pure,
 * reproducible function of its inputs.
 */
export class SimRuntime {
  private t = 0;
  private tasks: Task[] = [];
  private seqCounter = 0;

  now(): Millis {
    return this.t;
  }

  schedule(delay: Millis, fn: () => void): Cancel {
    const task: Task = { time: this.t + Math.max(0, delay), seq: this.seqCounter++, fn, canceled: false };
    this.insert(task);
    return () => {
      task.canceled = true;
    };
  }

  scheduleInterval(period: Millis, fn: () => void): Cancel {
    const p = Math.max(1, period);
    let canceled = false;
    const tick = (): void => {
      if (canceled) return;
      fn();
      if (!canceled) this.schedule(p, tick);
    };
    const cancelFirst = this.schedule(p, tick);
    return () => {
      canceled = true;
      cancelFirst();
    };
  }

  /** Advance virtual time by `ms`, running every task that becomes due. */
  advance(ms: Millis): void {
    const end = this.t + ms;
    for (;;) {
      const next = this.tasks[0];
      if (!next || next.time > end) break;
      this.tasks.shift();
      if (next.canceled) continue;
      this.t = next.time;
      next.fn();
    }
    this.t = end;
  }

  /** Run all pending work without a fixed horizon (bounded by `maxMs`). */
  runUntilIdle(maxMs: Millis = 60_000): void {
    const limit = this.t + maxMs;
    for (;;) {
      const next = this.tasks[0];
      if (!next || next.time > limit) break;
      this.tasks.shift();
      if (next.canceled) continue;
      this.t = next.time;
      next.fn();
    }
  }

  get pending(): number {
    return this.tasks.filter((t) => !t.canceled).length;
  }

  private insert(task: Task): void {
    let lo = 0;
    let hi = this.tasks.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      const m = this.tasks[mid]!;
      if (m.time < task.time || (m.time === task.time && m.seq < task.seq)) lo = mid + 1;
      else hi = mid;
    }
    this.tasks.splice(lo, 0, task);
  }
}

export interface SimClockOptions {
  /** Constant offset added to runtime time (simulates a wrong wall clock). */
  skew?: Millis;
  /** Clock rate error in parts-per-million (simulates drift). */
  driftPpm?: number;
}

/** A Clock backed by the runtime, with optional per-device skew and drift. */
export class SimClock implements Clock {
  constructor(
    private readonly rt: SimRuntime,
    private readonly opts: SimClockOptions = {},
  ) {}

  now(): Millis {
    const drift = (this.opts.driftPpm ?? 0) / 1_000_000;
    return this.rt.now() * (1 + drift) + (this.opts.skew ?? 0);
  }
}

/** A Scheduler backed by the runtime. */
export class SimScheduler implements Scheduler {
  constructor(private readonly rt: SimRuntime) {}

  setTimeout(fn: () => void, delayMs: Millis): Cancel {
    return this.rt.schedule(delayMs, fn);
  }
  setInterval(fn: () => void, periodMs: Millis): Cancel {
    return this.rt.scheduleInterval(periodMs, fn);
  }
}
