import type { BehaviorDefinition } from "../behavior.js";
import type { TimerHandle } from "../clock.js";

/** A timer of 0 s would keep the client PC busy with nothing else. */
const SHORTEST_MS = 50;

/** Built-in `Timer@1` behavior (interval & oneshot timers bound strictly to `ctx.signal`). */
export const timerBehavior: BehaviorDefinition = {
  kind: "Timer",
  version: 1,
  triggers: ["tick"],
  actions: ["start", "stop", "restart"],
  expressions: ["running"],
  create(ctx) {
    const everyMs = typeof ctx.props["every"] === "number" ? Math.max(SHORTEST_MS, ctx.props["every"]) : null;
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
