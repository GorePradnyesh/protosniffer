import type { Cancel, ChannelId, Client, Scheduler } from '@protosniffer/core';

export interface BotOptions {
  client: Client;
  scheduler: Scheduler;
  rng: () => number;
  cursorChannel?: ChannelId;
  cursorHz?: number;
}

/**
 * A headless synthetic player that streams cursor updates at a tick rate. Used
 * for load/soak tests and to exercise the high-frequency path deterministically.
 */
export class BotClient {
  sentCursor = 0;
  private timer: Cancel | null = null;
  private x = 0;
  private y = 0;

  constructor(private readonly opts: BotOptions) {}

  startCursorStream(): void {
    const hz = this.opts.cursorHz ?? 30;
    const period = 1000 / hz;
    const channel = this.opts.cursorChannel ?? 'cursor';
    this.timer = this.opts.scheduler.setInterval(() => {
      this.x = this.opts.rng() * 1000;
      this.y = this.opts.rng() * 1000;
      this.opts.client.send(channel, { x: this.x, y: this.y });
      this.sentCursor++;
    }, period);
  }

  stop(): void {
    if (this.timer) {
      this.timer();
      this.timer = null;
    }
  }
}
