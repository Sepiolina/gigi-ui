<script lang="ts">
  /** Minimize, maximize and close, for windows without the system's title bar (A-55). */
  import type { WindowFrame, WindowState } from "@gembarq/host-bridge";

  import type { BuiltinText } from "@gembarq/runtime-core";

  interface Props {
    frame: WindowFrame;
    state: WindowState;
    /** The names of the buttons in the language of the window; English without it. */
    say?: (text: BuiltinText) => string;
  }

  let { frame, state, say = (text) => text }: Props = $props();
  /** The middle button makes the window smaller again: out of the whole screen (A-80), or restored. */
  const big = $derived(state.maximized || state.fullscreen);
  const middle = $derived(say(state.fullscreen ? "Leave full screen" : state.maximized ? "Restore" : "Maximize"));
</script>

<div class="window-buttons" class:away={!state.focused} role="group" aria-label={say("Window")}>
  <button type="button" class="win-btn" aria-label={say("Minimize")} title={say("Minimize")} tabindex="-1" onclick={() => frame.minimize()}>
    <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M0.5 5h9" /></svg>
  </button>
  <button type="button" class="win-btn" aria-label={middle} title={state.fullscreen ? `${middle} (F11)` : middle} tabindex="-1" onclick={() => (state.fullscreen ? frame.setFullscreen(false) : frame.toggleMaximize())}>
    {#if big}
      <svg viewBox="0 0 10 10" aria-hidden="true"><path d="M2.5 2.5V1.6a1.1 1.1 0 0 1 1.1-1.1h4.8a1.1 1.1 0 0 1 1.1 1.1v4.8a1.1 1.1 0 0 1-1.1 1.1h-.9M1.6 2.5h4.8a1.1 1.1 0 0 1 1.1 1.1v4.8a1.1 1.1 0 0 1-1.1 1.1H1.6A1.1 1.1 0 0 1 .5 8.4V3.6a1.1 1.1 0 0 1 1.1-1.1Z" /></svg>
    {:else}
      <svg viewBox="0 0 10 10" aria-hidden="true"><rect x="0.5" y="0.5" width="9" height="9" rx="1.4" /></svg>
    {/if}
  </button>
  <button type="button" class="win-btn close" aria-label={say("Close")} title={say("Close")} tabindex="-1" onclick={() => frame.close()}>
    <svg viewBox="0 0 10 10" aria-hidden="true"><path d="m0.8 0.8 8.4 8.4M9.2 0.8 0.8 9.2" /></svg>
  </button>
</div>

<style>
  .window-buttons {
    display: flex;
    align-self: stretch;
    color: inherit;
  }
  .window-buttons.away {
    opacity: 0.5;
  }
  .window-buttons .win-btn {
    display: grid;
    place-items: center;
    width: 46px;
    height: auto;
    min-height: 0;
    padding: 0;
    border: none;
    border-radius: 0;
    background: transparent;
    color: inherit;
    cursor: default;
    transition: background 120ms ease-out, color 120ms ease-out;
  }
  .window-buttons .win-btn:hover:not(:disabled) {
    background: color-mix(in srgb, currentColor 12%, transparent);
  }
  .window-buttons .win-btn:active:not(:disabled) {
    background: color-mix(in srgb, currentColor 20%, transparent);
  }
  .window-buttons .win-btn.close:hover:not(:disabled) {
    background: #c42b1c;
    color: #ffffff;
  }
  .window-buttons .win-btn.close:active:not(:disabled) {
    background: #a32316;
    color: #ffffff;
  }
  svg {
    width: 11px;
    height: 11px;
    fill: none;
    stroke: currentColor;
    stroke-width: 1;
    stroke-linecap: round;
  }
</style>
