/** A timestamp or duration in milliseconds. */
export type Millis = number;

/** Cancels a previously-scheduled timeout/interval. */
export type Cancel = () => void;

/**
 * A monotonic high-resolution time source (like `performance.now()`).
 * NOT wall-clock time — only differences are meaningful. Injected so the
 * deterministic simulator can supply a virtual clock.
 */
export interface Clock {
  now(): Millis;
}

/**
 * Timer source. Injected so the simulator can drive time deterministically
 * instead of relying on the real event loop.
 */
export interface Scheduler {
  setTimeout(fn: () => void, delayMs: Millis): Cancel;
  setInterval(fn: () => void, periodMs: Millis): Cancel;
}

/** Real clock backed by `performance.now()` (available in Node 16+ and browsers). */
export const systemClock: Clock = {
  now: () => performance.now(),
};

/** Real scheduler backed by the host environment's timers. */
export const systemScheduler: Scheduler = {
  setTimeout(fn, delayMs) {
    const h = setTimeout(fn, delayMs);
    return () => clearTimeout(h);
  },
  setInterval(fn, periodMs) {
    const h = setInterval(fn, periodMs);
    return () => clearInterval(h);
  },
};
