import { createMockSimInfo } from "@gigiui/mock-sim";
import { describeRenderer } from "@gigiui/runtime-svelte";

/**
 * GIGI Studio visual IDE (Layout Canvas, Behaviors & Data Inspector, Event Sheet editor,
 * synced text editor, and Live Preview).
 * Implemented in PR-14 through PR-16 (RFC-001 §8).
 */
export function describeStudio(): {
  readonly rendererThemes: readonly string[];
  readonly mockHostKind: string;
} {
  return {
    rendererThemes: describeRenderer().themes,
    mockHostKind: createMockSimInfo().host.kind,
  };
}
