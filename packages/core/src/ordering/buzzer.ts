import type { Cancel, Clock, Millis, Scheduler } from '../clock/clock';
import type { BuzzerResultEntry } from '../protocol/messages';
import type { PlayerId, RoundId } from '../protocol/types';
import { hash32 } from '../util/ids';

export interface BuzzerRoundOptions {
  roundId: RoundId;
  /**
   * After the first buzz arrives, how long to keep collecting near-simultaneous
   * presses before resolving. Should be >= max expected clock-sync error +
   * network delay spread. Trades a tiny bounded latency for fairness.
   */
  fairnessWindowMs: Millis;
  clock: Clock;
  scheduler: Scheduler;
  onResolved: (ranking: BuzzerResultEntry[]) => void;
}

interface Buzz {
  playerId: PlayerId;
  stamp: Millis;
}

/**
 * Resolves "who pressed first" fairly by ranking on each client's *source*
 * timestamp (synced to host time) rather than on arrival order — so network
 * latency does not decide the winner. A fairness window bounds how long the host
 * waits for slow-but-earlier presses to arrive.
 */
export class BuzzerRound {
  readonly roundId: RoundId;
  private readonly fairnessWindowMs: Millis;
  private readonly scheduler: Scheduler;
  private readonly onResolved: (ranking: BuzzerResultEntry[]) => void;
  private readonly buzzes = new Map<PlayerId, Buzz>();
  private windowTimer: Cancel | null = null;
  private resolved = false;

  constructor(opts: BuzzerRoundOptions) {
    this.roundId = opts.roundId;
    this.fairnessWindowMs = Math.max(0, opts.fairnessWindowMs);
    this.scheduler = opts.scheduler;
    this.onResolved = opts.onResolved;
  }

  /** Record a buzz. Earliest stamp per player wins; later ones are ignored. */
  addBuzz(playerId: PlayerId, stamp: Millis): boolean {
    if (this.resolved) return false;
    const existing = this.buzzes.get(playerId);
    if (existing && existing.stamp <= stamp) return false;
    this.buzzes.set(playerId, { playerId, stamp });
    if (this.windowTimer === null) {
      this.windowTimer = this.scheduler.setTimeout(() => this.resolve(), this.fairnessWindowMs);
    }
    return true;
  }

  /** Resolve immediately (e.g. on round cancel). Idempotent. */
  forceResolve(): void {
    this.resolve();
  }

  get isResolved(): boolean {
    return this.resolved;
  }

  private resolve(): void {
    if (this.resolved) return;
    this.resolved = true;
    if (this.windowTimer) {
      this.windowTimer();
      this.windowTimer = null;
    }
    const sorted = [...this.buzzes.values()].sort((a, b) => {
      if (a.stamp !== b.stamp) return a.stamp - b.stamp;
      // Deterministic, reproducible tie-break for genuinely-simultaneous stamps.
      return hash32(a.playerId) - hash32(b.playerId);
    });
    const first = sorted[0];
    const ranking: BuzzerResultEntry[] = sorted.map((b, i) => ({
      playerId: b.playerId,
      stamp: b.stamp,
      offsetMs: first ? b.stamp - first.stamp : 0,
      rank: i + 1,
    }));
    this.onResolved(ranking);
  }
}
