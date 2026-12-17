import type { BehaviorDefinition } from "../behavior.js";
import { formatValue } from "../value.js";

/** Built-in `Toast@1` singleton behavior (`toast.info/success/warn/error`, RFC-001 §10.8). */
export const toastBehavior: BehaviorDefinition = {
  kind: "Toast",
  version: 1,
  triggers: [],
  actions: ["info", "success", "warn", "error"],
  expressions: [],
  create(ctx) {
    return {
      callAction(action, args) {
        if (ctx.signal.aborted) return null;
        if (
          action === "info" ||
          action === "success" ||
          action === "warn" ||
          action === "error"
        ) {
          ctx.emitToast(action, formatValue(args[0] ?? ""));
        }
        return null;
      },
    };
  },
};
