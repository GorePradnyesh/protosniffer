export type Listener<T> = (payload: T) => void;
export type Unsubscribe = () => void;

/**
 * Minimal dependency-free typed event emitter.
 * `Events` maps event name -> payload type.
 */
export class Emitter<Events extends Record<string, unknown>> {
  private listeners: { [K in keyof Events]?: Set<Listener<Events[K]>> } = {};

  on<K extends keyof Events>(event: K, fn: Listener<Events[K]>): Unsubscribe {
    let set = this.listeners[event];
    if (!set) {
      set = new Set();
      this.listeners[event] = set;
    }
    set.add(fn);
    return () => {
      this.listeners[event]?.delete(fn);
    };
  }

  emit<K extends keyof Events>(event: K, payload: Events[K]): void {
    const set = this.listeners[event];
    if (!set) return;
    // Copy so listeners can unsubscribe during emit.
    for (const fn of [...set]) fn(payload);
  }

  clear(): void {
    this.listeners = {};
  }
}
