import { BUILTIN_DESCRIPTORS } from "@gembarq/ir-types";
import { createRuntimeStatus, type RuntimeStatus } from "@gembarq/runtime-core";

export * from "./dom-key-source.js";
export * from "./drop-hit-test.js";
export { checkFit, type FitProblem, type FitReport } from "./fit-check.js";
export { screenScale, SPAN_FROM } from "./scale.js";
export { assetPath } from "./pdf/source.js";
export * from "./virtualize.js";
export * from "./widget-utils.js";
export * from "./window-drag.js";

/** Names of the built-in themes, in the order Studio shows them (A-55). */
export const BUILTIN_THEMES: readonly string[] = BUILTIN_DESCRIPTORS.themes.map((t) => t.id);

/** Renderer metadata linked to `@gembarq/runtime-core`. */
export interface RendererInfo {
  readonly framework: "svelte-5";
  readonly runtime: RuntimeStatus;
  readonly themes: readonly string[];
}

export function describeRenderer(): {
  readonly irVersion: number;
  readonly themes: readonly string[];
} {
  return {
    irVersion: createRuntimeStatus("mock").irVersion,
    themes: BUILTIN_THEMES,
  };
}

export function createRendererInfo(): RendererInfo {
  return {
    framework: "svelte-5",
    runtime: createRuntimeStatus("mock"),
    themes: BUILTIN_THEMES,
  };
}
