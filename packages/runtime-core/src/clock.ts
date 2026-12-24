/** Cancellable timer handle returned by [`Clock`]. */
export interface TimerHandle {
  cancel(): void;
}

/** Injectable clock abstraction supporting both wall-clock execution and deterministic tests. */
export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number, signal?: AbortSignal): TimerHandle;
  setInterval(fn: () => void, ms: number, signal?: AbortSignal): TimerHandle;
}

/** Real wall-clock implementation backed by `Date.now` / `setTimeout` / `setInterval`. */
export class SystemClock implements Clock {
  now(): number {
    return Date.now();
  }

  setTimeout(fn: () => void, ms: number, signal?: AbortSignal): TimerHandle {
    if (signal?.aborted) {
      return { cancel() {} };
    }
    let active = true;
    const onAbort = () => cancel();
    const id = globalThis.setTimeout(() => {
      if (!active) return;
      active = false;
      signal?.removeEventListener("abort", onAbort);
      fn();
    }, Math.max(0, ms));

    const cancel = () => {
      if (!active) return;
      active = false;
      globalThis.clearTimeout(id);
      signal?.removeEventListener("abort", onAbort);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    return { cancel };
  }

  setInterval(fn: () => void, ms: number, signal?: AbortSignal): TimerHandle {
    if (signal?.aborted) {
      return { cancel() {} };
    }
    let active = true;
    const onAbort = () => cancel();
    const id = globalThis.setInterval(() => {
      if (!active || signal?.aborted) {
        cancel();
        return;
      }
      fn();
    }, Math.max(1, ms));

    const cancel = () => {
      if (!active) return;
      active = false;
      globalThis.clearInterval(id);
      signal?.removeEventListener("abort", onAbort);
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    return { cancel };
  }
}

interface ScheduledTimer {
  readonly id: number;
  readonly fn: () => void;
  readonly intervalMs: number | null;
  readonly signal: AbortSignal | undefined;
  readonly onAbort: (() => void) | undefined;
  dueAt: number;
  cancelled: boolean;
}

/**
 * Deterministic virtual clock for conformance & unit tests (RFC-001 §9.10).
 * Fires due timers in exact `(dueAt, registrationOrder)` order and tracks `activeTimerCount`.
 */
export class VirtualClock implements Clock {
  private currentMs: number;
  private nextId = 1;
  private readonly timers = new Map<number, ScheduledTimer>();

  constructor(startMs = 0) {
    this.currentMs = startMs;
  }

  now(): number {
    return this.currentMs;
  }

  /** Number of currently active (uncancelled) timers registered on this clock. */
  get activeTimerCount(): number {
    return this.timers.size;
  }

  /** When the next timer is due, or `null` when none waits. */
  get nextDueAt(): number | null {
    let next: number | null = null;
    for (const t of this.timers.values()) if (next === null || t.dueAt < next) next = t.dueAt;
    return next;
  }

  setTimeout(fn: () => void, ms: number, signal?: AbortSignal): TimerHandle {
    return this.schedule(fn, Math.max(0, ms), null, signal);
  }

  setInterval(fn: () => void, ms: number, signal?: AbortSignal): TimerHandle {
    const period = Math.max(1, ms);
    return this.schedule(fn, period, period, signal);
  }

  /** Advances virtual time by `deltaMs` and executes all due timers in chronological order. */
  advanceBy(deltaMs: number): void {
    if (deltaMs < 0) {
      throw new Error(`VirtualClock cannot move backwards (${deltaMs})`);
    }
    this.advanceTo(this.currentMs + deltaMs);
  }

  /** Advances virtual time to `targetMs` and executes all due timers up to `targetMs`. */
  advanceTo(targetMs: number): void {
    if (targetMs < this.currentMs) {
      throw new Error(`VirtualClock target ${targetMs} < current ${this.currentMs}`);
    }
    for (;;) {
      let next: ScheduledTimer | undefined;
      for (const timer of this.timers.values()) {
        if (timer.cancelled || timer.dueAt > targetMs) continue;
        if (
          !next ||
          timer.dueAt < next.dueAt ||
          (timer.dueAt === next.dueAt && timer.id < next.id)
        ) {
          next = timer;
        }
      }
      if (!next) {
        break;
      }
      this.currentMs = next.dueAt;
      if (next.signal?.aborted) {
        this.removeTimer(next);
        continue;
      }
      if (next.intervalMs !== null) {
        next.dueAt += next.intervalMs;
      } else {
        this.removeTimer(next);
      }
      next.fn();
    }
    this.currentMs = targetMs;
  }

  private schedule(
    fn: () => void,
    delayMs: number,
    intervalMs: number | null,
    signal: AbortSignal | undefined,
  ): TimerHandle {
    if (signal?.aborted) {
      return { cancel() {} };
    }
    const id = this.nextId++;
    const entry: ScheduledTimer = {
      id,
      fn,
      intervalMs,
      signal,
      onAbort: undefined,
      dueAt: this.currentMs + delayMs,
      cancelled: false,
    };
    const cancel = () => this.removeTimer(entry);
    if (signal) {
      const onAbort = () => cancel();
      (entry as { onAbort: (() => void) | undefined }).onAbort = onAbort;
      signal.addEventListener("abort", onAbort, { once: true });
    }
    this.timers.set(id, entry);
    return { cancel };
  }

  private removeTimer(entry: ScheduledTimer): void {
    if (entry.cancelled) return;
    entry.cancelled = true;
    this.timers.delete(entry.id);
    if (entry.signal && entry.onAbort) {
      entry.signal.removeEventListener("abort", entry.onAbort);
    }
  }
}
