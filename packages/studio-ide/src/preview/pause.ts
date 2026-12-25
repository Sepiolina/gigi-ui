import { SystemClock, type Clock, type KeyEventSource, type TimerHandle } from "@gembarq/runtime-core";

interface Waiting {
  readonly fn: () => void;
  /** Runs again every so many ms, or `null` for once. */
  readonly every: number | null;
  /** Ms still to wait when the clock stood still. */
  left: number;
  /** When it is due, while the clock runs. */
  due: number;
  handle: TimerHandle | null;
}

/**
 * A clock that can stand still (A-71): while it does, `now` keeps its value and no timer fires.
 * Afterwards every timer waits the rest of its time, and `now` is the real time again.
 */
export class PausableClock implements Clock {
  private readonly waiting = new Set<Waiting>();
  private stoppedAt: number | null = null;
  private onGo: Array<() => void> = [];

  constructor(private readonly base: Clock = new SystemClock()) {}

  get paused(): boolean {
    return this.stoppedAt !== null;
  }

  now(): number {
    return this.stoppedAt ?? this.base.now();
  }

  setTimeout(fn: () => void, ms: number, signal?: AbortSignal): TimerHandle {
    return this.add(fn, ms, null, signal);
  }

  setInterval(fn: () => void, ms: number, signal?: AbortSignal): TimerHandle {
    return this.add(fn, ms, ms, signal);
  }

  /** Resolves at once while the clock runs, else when it goes on. */
  running(): Promise<void> {
    return this.paused ? new Promise((resolve) => this.onGo.push(resolve)) : Promise.resolve();
  }

  pause(): void {
    if (this.paused) return;
    const now = this.base.now();
    this.stoppedAt = now;
    for (const w of this.waiting) {
      w.handle?.cancel();
      w.handle = null;
      w.left = Math.max(0, w.due - now);
    }
  }

  resume(): void {
    if (!this.paused) return;
    this.stoppedAt = null;
    for (const w of [...this.waiting]) this.arm(w);
    for (const go of this.onGo.splice(0)) go();
  }

  private add(fn: () => void, ms: number, every: number | null, signal: AbortSignal | undefined): TimerHandle {
    if (signal?.aborted) return { cancel() {} };
    const w: Waiting = { fn, every, left: Math.max(0, ms), due: 0, handle: null };
    const cancel = (): void => {
      w.handle?.cancel();
      this.waiting.delete(w);
      signal?.removeEventListener("abort", cancel);
    };
    signal?.addEventListener("abort", cancel, { once: true });
    this.waiting.add(w);
    if (!this.paused) this.arm(w);
    return { cancel };
  }

  private arm(w: Waiting, from = this.base.now()): void {
    w.due = from + w.left;
    w.handle = this.base.setTimeout(() => {
      if (w.every === null) this.waiting.delete(w);
      else {
        // From when it was due, not from now: late timers must not add up.
        w.left = w.every;
        this.arm(w, w.due);
      }
      w.fn();
    }, Math.max(0, w.due - this.base.now()));
  }
}

/** Keys that reach the app only while it runs: a scanner does nothing on a paused screen. */
export function pausableKeys(keys: KeyEventSource, clock: PausableClock): KeyEventSource {
  return {
    onKeyDown: (listener) => keys.onKeyDown((e) => {
      if (!clock.paused) listener(e);
    }),
    onBlur: (listener) => keys.onBlur(listener),
  };
}
