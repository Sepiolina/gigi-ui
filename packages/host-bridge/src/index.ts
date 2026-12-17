import { IR_VERSION } from "@gigiui/ir-types";
import type { HostBridgeInfo } from "./types.js";

export * from "./types.js";
export * from "./fake-host.js";
export * from "./tauri-host.js";

export function createHostBridgeInfo(kind: HostBridgeInfo["kind"]): HostBridgeInfo {
  return { kind, irVersion: IR_VERSION };
}
