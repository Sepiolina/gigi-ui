import type { AlertKind } from "../alerts.js";
import type { BehaviorDefinition } from "../behavior.js";

/**
 * Built-in `Alert@1` singleton: popups the event waits for (`alert.show/ask/hold/unlock`, A-54,
 * and `alert.choose`, A-81).
 * The rules are in `alerts.ts`; `GembarqRuntime` runs the calls, as it does for `toast`.
 */
export const alertBehavior: BehaviorDefinition = {
  kind: "Alert",
  version: 1,
  triggers: [],
  actions: ["show", "ask", "hold", "unlock", "choose"],
  expressions: [],
  create(ctx) {
    return {
      callAction(action, args) {
        return ctx.openAlert?.(action as AlertKind, args, ctx.signal) ?? null;
      },
    };
  },
};
