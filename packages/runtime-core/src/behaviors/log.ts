import type { BehaviorDefinition } from "../behavior.js";

/**
 * Built-in `Log@1` singleton (`log.debug/info/warn/error`, A-38). `GembarqRuntime` handles the
 * calls itself (they need the screen and event of the run), so instances do nothing.
 */
export const logBehavior: BehaviorDefinition = {
  kind: "Log",
  version: 1,
  triggers: [],
  actions: ["debug", "info", "warn", "error"],
  expressions: [],
  create() {
    return {};
  },
};
