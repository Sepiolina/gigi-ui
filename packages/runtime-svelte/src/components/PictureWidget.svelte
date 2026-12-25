<script lang="ts">
  import type { GembarqRuntime } from "@gembarq/runtime-core";
  import { fillWindow, type HeightRule } from "../fill-window.js";
  import type { Say } from "../widget-utils.js";
  import { assetPath } from "../pdf/source.js";

  /** `Image`: a picture from the app's `assets` folder (A-56), or one given as a `data:` address. */
  interface Props {
    src: string;
    alt: string;
    /** Fixed height; 0 for the picture's own. */
    height: number;
    /** A height that follows the window, in place of `height` (A-58). */
    rule: HeightRule | null;
    runtime: GembarqRuntime;
    say: Say;
  }

  let { src, alt, height, rule, runtime, say }: Props = $props();

  let url = $state<string | null>(null);
  let missing = $state(false);

  $effect(() => {
    const path = assetPath(src);
    missing = false;
    if (path === null) {
      url = src || null;
      return;
    }
    let current = true;
    url = null;
    runtime.host.assetUrl(path).then(
      (u) => {
        if (!current) return;
        url = u;
        missing = u === null;
      },
      () => current && (missing = true),
    );
    return () => (current = false);
  });
</script>

{#snippet picture(style: string | undefined)}
{#if url !== null && !missing}
  <img class="gembarq-picture" src={url} {alt} {style} onerror={() => (missing = true)} />
{:else}
  <div class="gembarq-picture-gap" role="img" aria-label={alt || say("Picture")} {style}>
    {#if missing || src === ""}
      <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15.5 9.5h.01" /></svg>
      <span>{alt || src || say("No picture chosen")}</span>
    {/if}
  </div>
{/if}
{/snippet}

{#if rule}
  <div class="gembarq-fill-slot" use:fillWindow={rule}>{@render picture(undefined)}</div>
{:else}
  {@render picture(height > 0 ? `height:calc(${height}px * var(--gembarq-scale));object-fit:contain;` : undefined)}
{/if}
