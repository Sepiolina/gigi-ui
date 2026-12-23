<script lang="ts">
  import type { GembarqRuntime } from "@gembarq/runtime-core";
  import { assetPath } from "../pdf/source.js";

  /** `Image`: a picture from the app's `assets` folder (A-56), or one given as a `data:` address. */
  interface Props {
    src: string;
    alt: string;
    height: number;
    runtime: GembarqRuntime;
  }

  let { src, alt, height, runtime }: Props = $props();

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

{#if url !== null && !missing}
  <img src={url} {alt} style={height > 0 ? `height:${height}px;object-fit:contain;` : "max-width:100%;"} onerror={() => (missing = true)} />
{:else}
  <div class="gembarq-picture-gap" role="img" aria-label={alt || "Picture"} style={height > 0 ? `height:${height}px;` : ""}>
    {#if missing || src === ""}
      <svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round" aria-hidden="true"><path d="M4 5h16v14H4zM4 16l5-5 4 4 2-2 5 5M15.5 9.5h.01" /></svg>
      <span>{alt || src || "No picture chosen"}</span>
    {/if}
  </div>
{/if}
