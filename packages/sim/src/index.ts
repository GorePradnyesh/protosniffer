import { MemoryNetwork } from '@protosniffer/transport-memory';
import type { LinkModel } from '@protosniffer/transport-memory';
import { mulberry32 } from './rng';
import { SimRuntime, SimScheduler } from './runtime';

export { SimRuntime, SimClock, SimScheduler } from './runtime';
export type { SimClockOptions } from './runtime';
export { mulberry32 } from './rng';
export { BotClient } from './bot';
export type { BotOptions } from './bot';

// Convenience re-exports so tests/harnesses need one import.
export { MemoryNetwork, perfectLink, makeLink } from '@protosniffer/transport-memory';
export type { LinkModel, LinkOptions } from '@protosniffer/transport-memory';

export interface SimWorld {
  rt: SimRuntime;
  scheduler: SimScheduler;
  network: MemoryNetwork;
  rng: () => number;
  /** Advance virtual time by `ms`, running all due work. */
  advance(ms: number): void;
}

export interface SimWorldOptions {
  seed?: number;
  link?: LinkModel;
}

/** Wire up a runtime + scheduler + in-memory network for a deterministic test. */
export function createSimWorld(opts: SimWorldOptions = {}): SimWorld {
  const rt = new SimRuntime();
  const scheduler = new SimScheduler(rt);
  const rng = mulberry32(opts.seed ?? 1);
  const network = new MemoryNetwork({ scheduler, rng, link: opts.link });
  return {
    rt,
    scheduler,
    network,
    rng,
    advance: (ms: number) => rt.advance(ms),
  };
}
