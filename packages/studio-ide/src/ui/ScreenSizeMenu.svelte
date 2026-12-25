<script lang="ts">
  /** Other screen sizes to try the layout on, and one's own (A-56). */
  import { tr } from "../i18n/index.js";
  import { MORE_SCREENS, ownScreen, SCREEN_LIMITS, type Breakpoint } from "../model/canvas.js";
  import PopButton from "./PopButton.svelte";
  import Icon from "./Icon.svelte";

  interface Props {
    current: Breakpoint | null;
    screens?: readonly Breakpoint[];
    onPick: (b: Breakpoint) => void;
    /** Offers to go back to the space there is (the Preview). */
    onFree?: () => void;
    label?: string;
  }

  let { current, screens = MORE_SCREENS, onPick, onFree, label }: Props = $props();
  const name = $derived(label ?? tr("Other screen size"));
  let open = $state(false);
  let width = $state<number | null>(null);
  let height = $state<number | null>(null);
  const own = $derived(ownScreen(width, height));
  const other = $derived(current !== null && (onFree !== undefined || screens.some((s) => s.id === current.id) || current.id === "own"));

  $effect.pre(() => {
    if (!open) return;
    width = current?.width ?? 1280;
    height = current?.height ?? 800;
  });

  function pick(b: Breakpoint): void {
    open = false;
    onPick(b);
  }
</script>

<PopButton label={name} title={name} kind="btn screen-btn {other ? 'on' : ''}" panel="screen-panel" bind:open>
  {#snippet button()}<Icon name="station" size={15} />{#if other && current}<span>{current.label}</span>{:else if onFree}<span>{tr("Fits here")}</span>{/if}<Icon name="chevron-down" size={12} />{/snippet}
  <div class="screen-list" role="radiogroup" aria-label={name}>
    {#if onFree}
      <button type="button" role="radio" aria-checked={current === null} onclick={() => ((open = false), onFree())}><b>{tr("Fits here")}</b><span>{tr("The space in Studio")}</span></button>
    {/if}
    {#each screens as s (s.id)}
      <button type="button" role="radio" aria-checked={current?.id === s.id} onclick={() => pick(s)}><b>{s.label}</b><span>{s.note ?? ""}</span></button>
    {/each}
  </div>
  <form
    class="own-screen"
    onsubmit={(e) => {
      e.preventDefault();
      if (own) pick(own);
    }}
  >
    <input type="number" aria-label={tr("Width in pixels")} min={SCREEN_LIMITS.min} max={SCREEN_LIMITS.max} bind:value={width} />
    <span>×</span>
    <input type="number" aria-label={tr("Height in pixels")} min={SCREEN_LIMITS.min} max={SCREEN_LIMITS.max} bind:value={height} />
    <button class="btn" disabled={!own}>{tr("Use this size")}</button>
  </form>
</PopButton>
