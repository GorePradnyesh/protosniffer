import type { Clock, Millis } from './clock';

export interface SyncSample {
  /** Estimated (host clock − local clock) at the sample instant. */
  offset: Millis;
  /** Round-trip time for the probe that produced this sample. */
  rtt: Millis;
}

export interface ClockSyncOptions {
  /** How many recent samples to retain for min-RTT selection. */
  windowSize?: number;
}

/**
 * Cristian/SNTP-style clock synchronization (client side).
 *
 * For each probe the client records t0 (send), the host echoes t1 (its receive)
 * and t2 (its send), and the client records t3 (receive). Assuming symmetric
 * delay:
 *   offset = ((t1 − t0) + (t2 − t3)) / 2     // host − local
 *   rtt    = (t3 − t0) − (t2 − t1)
 *
 * WiFi jitter makes any single probe noisy, so we keep a window of samples and
 * trust the one with the smallest RTT (least affected by random queuing delay).
 */
export class ClockSync {
  private samples: SyncSample[] = [];
  private best: SyncSample | null = null;
  private readonly windowSize: number;

  constructor(
    private readonly clock: Clock,
    opts: ClockSyncOptions = {},
  ) {
    this.windowSize = Math.max(1, opts.windowSize ?? 8);
  }

  /** Feed one completed probe. `t3` defaults to the current local time. */
  addSample(t0: Millis, t1: Millis, t2: Millis, t3: Millis = this.clock.now()): SyncSample {
    const offset = (t1 - t0 + (t2 - t3)) / 2;
    const rtt = t3 - t0 - (t2 - t1);
    const sample: SyncSample = { offset, rtt };
    this.samples.push(sample);
    if (this.samples.length > this.windowSize) this.samples.shift();
    // Min-RTT selection: the fastest round trip is the most trustworthy.
    this.best = this.samples.reduce((a, b) => (b.rtt < a.rtt ? b : a), sample);
    return sample;
  }

  get ready(): boolean {
    return this.best !== null;
  }

  /** Best current estimate of (host clock − local clock). */
  get offset(): Millis {
    return this.best?.offset ?? 0;
  }

  /** RTT of the currently-trusted sample. */
  get rtt(): Millis {
    return this.best?.rtt ?? 0;
  }

  /** Map a local time (default: now) into the shared host/session timeframe. */
  sessionTime(localNow: Millis = this.clock.now()): Millis {
    return localNow + this.offset;
  }
}
