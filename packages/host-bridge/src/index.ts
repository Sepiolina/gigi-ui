import { IR_VERSION } from "@gigiui/ir-types";

/**
 * HostBridge abstraction separating @gigiui/runtime-core from TauriHost, MockHost, and FakeHost.
 * Full IPC contract implemented in PR-07 and PR-12 (RFC-001 §10.1, §10.3).
 */
export interface HostBridgeInfo {
  readonly kind: "tauri" | "mock" | "fake";
  readonly irVersion: typeof IR_VERSION;
}

export function createHostBridgeInfo(kind: HostBridgeInfo["kind"]): HostBridgeInfo {
  return { kind, irVersion: IR_VERSION };
}
