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
  let paused = $state(false);
  let go = $state<HTMLButtonElement | undefined>(undefined);
  // The app has no focus while it stands still, so Enter lets it go on.
  $effect(() => go?.focus());
  $effect(() => {
    const s = session;
    paused = s.status().paused;
    s.onPause = (on) => (paused = on);
    live = s.status().live;
    s.onLive = (m) => (live = m);
    return () => {
      s.onLive = null;
      s.onPause = null;
    };
  });
</script>

<div class="gembarq-preview-root">
  <div class="gembarq-preview-pill" class:live={live !== null} role="status" data-testid="preview-pill">{live ? session.load.badge?.live : session.load.badge?.mock}</div>
  <div class="gembarq-preview-app" inert={paused}><GembarqApp runtime={session.runtime} /></div>
  {#if paused}
    <div class="gembarq-preview-paused" role="status">
      <strong>{session.load.pausedWords?.title}</strong>
      <button type="button" bind:this={go} onclick={() => session.run({ kind: "pause", on: false })}>{session.load.pausedWords?.resume}</button>
    </div>
  {/if}
</div>

<style>
  .gembarq-preview-root { position: relative; min-height: 100vh; }
  /* A short screen still fills the window, as it does on the client PC. */
  .gembarq-preview-app > :global(.gembarq-root) { min-height: 100vh; }
  .gembarq-preview-paused {
    position: fixed; top: 12px; left: 50%; transform: translateX(-50%); z-index: 1001; display: flex; align-items: center; gap: 12px;
    padding: 7px 8px 7px 16px; border-radius: 999px; background: #10151c; color: #fff; box-shadow: 0 6px 24px rgb(0 0 0 / 0.35);
    font: 500 14px/1.4 system-ui, "Noto Sans Thai", sans-serif;
  }
  .gembarq-preview-paused button { font: inherit; font-weight: 600; padding: 5px 14px; border: none; border-radius: 999px; background: #8cc4ff; color: #0b2540; cursor: pointer; }
  .gembarq-preview-paused button:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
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
