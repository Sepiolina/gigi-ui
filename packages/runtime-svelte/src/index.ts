import { createRuntimeStatus, type RuntimeStatus } from "@gembarq/runtime-core";

export * from "./dom-key-source.js";
export * from "./drop-hit-test.js";
export * from "./virtualize.js";
export * from "./widget-utils.js";

/** Built-in high-contrast industrial themes supported by `@gembarq/runtime-svelte`. */
export const BUILTIN_THEMES = ["industrial-dark", "industrial-light"] as const;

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
