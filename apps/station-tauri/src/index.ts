import { createHostBridgeInfo } from "@gigiui/host-bridge";
import { describeRenderer } from "@gigiui/runtime-svelte";

/**
 * GIGI Station desktop client frontend entrypoint stub.
 * Tauri v2 host (`src-tauri`) and Svelte entry are wired in PR-12 (RFC-001 §10, §13.5).
 */
export function describeStationApp(): {
  readonly hostKind: string;
  readonly themes: readonly string[];
} {
  return {
    hostKind: createHostBridgeInfo("tauri").kind,
    themes: describeRenderer().themes,
  };
}
