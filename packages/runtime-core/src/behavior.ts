import type { HostBridge } from "@gigiui/host-bridge";
import type { IrBehaviorScope } from "@gigiui/ir-types";
import type { Clock, TimerHandle } from "./clock.js";
import type { TraceLog } from "./trace.js";
import type { RuntimeValue } from "./value.js";

/** Context provided to a behavior instance on creation (RFC-001 §10.9). */
export interface BehaviorContext {
  readonly scope: IrBehaviorScope;
  readonly scopeId: string;
  readonly epoch: number;
  readonly behaviorId: number;
  readonly name: string;
  readonly props: Readonly<Record<string, RuntimeValue>>;
  readonly signal: AbortSignal;
  readonly host: HostBridge;
  readonly clock: Clock;
  readonly trace: TraceLog;
  /** Emits a behavior trigger into the runtime dispatcher FIFO. */
  emit(event: string, binders?: readonly RuntimeValue[]): void;
}

/** Live behavior instance created when its owning scope opens and disposed on scope exit. */
export interface BehaviorInstance {
  /** Synchronous action call (`refresh.restart()`, `banner_reset.start()`, …). */
  callAction?(action: string, args: readonly RuntimeValue[]): RuntimeValue | Promise<RuntimeValue>;
  /** Reactive read-only expression property (`refresh.running`, `feed.connected`, …). */
  readExpr?(prop: string): RuntimeValue;
  /** Cleanup hook invoked after `ctx.signal` aborts. */
  dispose?(): void;
}

/** Plugin contract for a behavior kind (`Timer`, `KeyInput`, `HttpStream`, …). */
export interface BehaviorDefinition {
  readonly kind: string;
  readonly version: number;
  create(ctx: BehaviorContext): BehaviorInstance;
}

/** Registry mapping behavior kind names to their [`BehaviorDefinition`]. */
export class BehaviorRegistry {
  private readonly defs = new Map<string, BehaviorDefinition>();

  register(def: BehaviorDefinition): this {
    this.defs.set(def.kind, def);
    return this;
  }

  get(kind: string): BehaviorDefinition | undefined {
    return this.defs.get(kind);
  }

  kinds(): string[] {
    return [...this.defs.keys()].sort();
  }
}

/**
 * Built-in minimal `Timer` behavior registered by default in `runtime-core` so PR-07
 * conformance tests can verify station-local timer teardown on `station.exit` (RFC-001 §9.8).
 * Full v1 behavior suite (KeyInput, HttpStream, FilePicker, FileWatcher, etc.) is added in PR-08.
 */
export const coreTimerBehavior: BehaviorDefinition = {
  kind: "Timer",
  version: 1,
  create(ctx) {
    const everyMs = typeof ctx.props["every"] === "number" ? ctx.props["every"] : null;
    const onceMs = typeof ctx.props["once"] === "number" ? ctx.props["once"] : null;
    const autostart = ctx.props["autostart"] === true;
    const immediate = ctx.props["immediate"] === true;

    let running = false;
    let handle: TimerHandle | null = null;

    const stop = () => {
      running = false;
      if (handle) {
        handle.cancel();
        handle = null;
      }
    };

    const start = () => {
      if (ctx.signal.aborted) return;
      stop();
      running = true;
      if (everyMs !== null) {
        if (immediate) {
          ctx.emit("tick", []);
        }
        if (!ctx.signal.aborted && running) {
          handle = ctx.clock.setInterval(
            () => {
              if (!ctx.signal.aborted && running) {
                ctx.emit("tick", []);
              }
            },
            everyMs,
            ctx.signal,
          );
        }
      } else if (onceMs !== null) {
        handle = ctx.clock.setTimeout(
          () => {
            running = false;
            handle = null;
            if (!ctx.signal.aborted) {
              ctx.emit("tick", []);
            }
          },
          onceMs,
          ctx.signal,
        );
      }
    };

    ctx.signal.addEventListener("abort", stop, { once: true });

    if (autostart) {
      start();
    }

    return {
      callAction(action) {
        if (action === "start" || action === "restart") {
          start();
        } else if (action === "stop") {
          stop();
        }
        return null;
      },
      readExpr(prop) {
        if (prop === "running") return running;
        return null;
      },
      dispose: stop,
    };
  },
};

/** Creates a [`BehaviorRegistry`] pre-populated with `runtime-core`'s built-in `Timer`. */
export function createCoreBehaviorRegistry(): BehaviorRegistry {
  return new BehaviorRegistry().register(coreTimerBehavior);
}
