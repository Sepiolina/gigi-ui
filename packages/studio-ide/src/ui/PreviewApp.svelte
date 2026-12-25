<script lang="ts">
  import { GembarqApp } from "@gembarq/runtime-svelte/svelte";
  import type { LiveMode, PreviewSession } from "../preview/session.js";

  /** Content of the preview iframe (RFC-001 §8.5): the running app with mock services, or test
   * servers in Live mode (A-52). */
  interface Props {
    session: PreviewSession;
  }

  let { session }: Props = $props();
  let live = $state.raw<LiveMode | null>(null);
  $effect(() => {
    const s = session;
    live = s.status().live;
    s.onLive = (m) => (live = m);
    return () => (s.onLive = null);
  });
</script>

<div class="gembarq-preview-root">
  <div class="gembarq-preview-pill" class:live={live !== null} role="status" data-testid="preview-pill">{live ? session.load.badge?.live : session.load.badge?.mock}</div>
  <GembarqApp runtime={session.runtime} />
</div>

<style>
  .gembarq-preview-root { position: relative; min-height: 100vh; }
  /* A short screen still fills the window, as it does on the client PC. */
  .gembarq-preview-root > :global(.gembarq-root) { min-height: 100vh; }
  .gembarq-preview-pill {
    position: fixed; right: 8px; bottom: 8px; z-index: 1000; pointer-events: none;
    font: 600 11px/1.6 system-ui, sans-serif; letter-spacing: 0.05em;
    color: #0b2540; background: #8cc4ff; border-radius: 10px; padding: 0 10px; opacity: 0.9;
    transition: opacity 0.15s;
  }
  /* Out of the way while the app is used. Test servers are real, so that one stays. */
  .gembarq-preview-root:hover .gembarq-preview-pill:not(.live) { opacity: 0; }
  .gembarq-preview-pill.live { color: #1c1208; background: #f08030; }
</style>
