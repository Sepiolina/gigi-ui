import type { GembarqRuntime } from "@gembarq/runtime-core";
import { assetPath } from "./pdf/source.js";

/** A picture being fetched: its address once it is there, or that it is missing. */
export interface PictureUrl {
  readonly url: string | null;
  readonly missing: boolean;
  /** The browser could not draw it. */
  failed(): void;
}

/**
 * Finds the picture `src` names in the app's `assets` folder (A-56); a `data:` address is used as it
 * is. Call it while a component is set up.
 */
export function pictureUrl(src: () => string, runtime: () => GembarqRuntime): PictureUrl {
  let url = $state<string | null>(null);
  let missing = $state(false);

  $effect(() => {
    const path = assetPath(src());
    missing = false;
    if (path === null) {
      url = src() || null;
      return;
    }
    let current = true;
    url = null;
    runtime().host.assetUrl(path).then(
      (u) => {
        if (!current) return;
        url = u;
        missing = u === null;
      },
      () => current && (missing = true),
    );
    return () => (current = false);
  });

  return {
    get url() {
      return url;
    },
    get missing() {
      return missing;
    },
    failed: () => (missing = true),
  };
}
