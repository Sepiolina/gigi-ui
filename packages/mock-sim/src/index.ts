import { createHostBridgeInfo, type HostBridgeInfo } from "@gigiui/host-bridge";
import { IR_VERSION } from "@gigiui/ir-types";

/**
 * REST Mock Simulator engine powering GIGI Studio's Live Preview without hitting production APIs.
 * Implemented in PR-09 and PR-16 (RFC-001 §8.5).
 */
export interface MockSimInfo {
  readonly irVersion: typeof IR_VERSION;
  readonly host: HostBridgeInfo;
}

export function createMockSimInfo(): MockSimInfo {
  return {
    irVersion: IR_VERSION,
    host: createHostBridgeInfo("mock"),
  };
}
