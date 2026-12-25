<script lang="ts">
  /** Screen sizes to pick from, and one's own (A-56). */
  import { tr } from "../i18n/index.js";
  import { ownScreen, SCREEN_LIMITS, type Breakpoint } from "../model/canvas.js";

  interface Props {
    /** Name of the list. */
    name: string;
    current: Breakpoint | null;
    screens: readonly Breakpoint[];
    onPick: (b: Breakpoint) => void;
    /** Offers to go back to the space there is (the Preview). */
    onFree?: (() => void) | undefined;
  }

  let { name, current, screens, onPick, onFree }: Props = $props();
  // The numbers of the size in use, until the author types others.
  let width = $state<number | null>(null);
  let height = $state<number | null>(null);
  $effect.pre(() => {
    width = current?.width ?? 1280;
    height = current?.height ?? 800;
  });
  const own = $derived(ownScreen(width, height));
</script>

<div class="screen-list" role="radiogroup" aria-label={name}>
  {#if onFree}
    <button type="button" role="radio" aria-checked={current === null} onclick={onFree}><b>{tr("Fits here")}</b><span>{tr("The space in Studio")}</span></button>
  {/if}
  {#each screens as s (s.id)}
    <button type="button" role="radio" aria-checked={current?.id === s.id} onclick={() => onPick(s)}><b>{s.label}</b><span>{s.note ?? ""}</span></button>
  {/each}
</div>
<form
  class="own-screen"
  onsubmit={(e) => {
    e.preventDefault();
    if (own) onPick(own);
  }}
>
  <input type="number" aria-label={tr("Width in pixels")} min={SCREEN_LIMITS.min} max={SCREEN_LIMITS.max} bind:value={width} />
  <span>×</span>
  <input type="number" aria-label={tr("Height in pixels")} min={SCREEN_LIMITS.min} max={SCREEN_LIMITS.max} bind:value={height} />
  <button class="btn" disabled={!own}>{tr("Use this size")}</button>
</form>
