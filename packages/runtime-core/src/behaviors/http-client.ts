import type { BehaviorDefinition } from "../behavior.js";

/**
 * Built-in `HttpClient@1` descriptor registration.
 * Actual endpoint invocation and typed JSON decoding run through `GembarqRuntime` (`await_endpoint`)
 * over `HostBridge.httpRequest` (RFC-001 §10.4).
 */
export const httpClientBehavior: BehaviorDefinition = {
  kind: "HttpClient",
  version: 1,
  triggers: [],
  actions: [],
  expressions: [],
  create() {
    return {};
  },
};
