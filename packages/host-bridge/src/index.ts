import { IR_VERSION } from "@gembarq/ir-types";
import type { HostBridgeInfo } from "./types.js";

export * from "./types.js";
export * from "./code-page.js";
export * from "./fake-host.js";
export * from "./memory-folders.js";
export * from "./memory-records.js";
export * from "./tauri-host.js";
export * from "./window-frame.js";

export function createHostBridgeInfo(kind: HostBridgeInfo["kind"]): HostBridgeInfo {
  return { kind, irVersion: IR_VERSION };
}
