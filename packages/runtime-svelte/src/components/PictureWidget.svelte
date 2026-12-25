<script lang="ts">
  import type { GembarqRuntime } from "@gembarq/runtime-core";
  import { fillWindow, type HeightRule } from "../fill-window.js";
  import type { Say } from "../widget-utils.js";
  import { pictureUrl } from "../picture-url.svelte.js";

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
    /** Covers its space instead of showing all of the picture (A-70). */
    cover?: boolean;
    /** Corner radius in pixels, or `null` for that of a picture. */
    radius?: number | null;
  }

  let { src, alt, height, rule, runtime, say, cover = false, radius = null }: Props = $props();

  const own = $derived(`${cover ? "object-fit:cover;width:100%;" : ""}${radius === null ? "" : `border-radius:${radius}px;`}`);
  const pic = pictureUrl(() => src, () => runtime);
</script>

{#snippet picture(style: string | undefined)}
{#if pic.url !== null && !pic.missing}
  <img class="gembarq-picture" src={pic.url} {alt} {style} onerror={pic.failed} />
{:else}
  <div class="gembarq-picture-gap" role="img" aria-label={alt || say("Picture")} {style}>
    {#if pic.missing || src === ""}
      <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15.5 9.5h.01" /></svg>
      <span>{alt || src || say("No picture chosen")}</span>
    {/if}
  </div>
{/if}
{/snippet}

{#if rule}
  <div class="gembarq-fill-slot" use:fillWindow={rule}>{@render picture(own || undefined)}</div>
{:else}
  {@render picture(`${height > 0 ? `height:calc(${height}px * var(--gembarq-scale));object-fit:contain;` : ""}${own}` || undefined)}
{/if}
