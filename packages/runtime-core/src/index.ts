import { createHostBridgeInfo, type HostBridgeInfo } from "@gigiui/host-bridge";
import { IR_VERSION } from "@gigiui/ir-types";

/**
 * Framework-agnostic event sheet interpreter, concurrency scheduler, and station teardown engine.
 * Implemented in PR-07 and PR-08 (RFC-001 §9).
 */
export interface RuntimeStatus {
  readonly irVersion: typeof IR_VERSION;
  readonly host: HostBridgeInfo;
}

export function createRuntimeStatus(kind: HostBridgeInfo["kind"]): RuntimeStatus {
  return {
    irVersion: IR_VERSION,
    host: createHostBridgeInfo(kind),
  };
}
