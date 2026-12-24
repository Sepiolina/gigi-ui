<script lang="ts">
  /** A button that opens a small panel next to it; Escape or a press elsewhere closes it (A-55). */
  import type { Snippet } from "svelte";
  import { floating } from "./floating.js";
  import { leave } from "./motion.js";

  interface Props {
    /** Name of the button and of its panel. */
    label: string;
    title?: string;
    /** Class of the button. */
    kind?: string;
    /** Class of the panel. */
    panel?: string;
    disabled?: boolean;
    open?: boolean;
    maxHeight?: number;
    button: Snippet;
    children: Snippet;
  }

  let { label, title, kind = "icon-btn", panel = "", disabled = false, open = $bindable(false), maxHeight = 640, button, children }: Props = $props();
  let trigger = $state<HTMLButtonElement | undefined>(undefined);
  let pop = $state<HTMLElement | undefined>(undefined);

  $effect(() => {
    if (open) (pop?.querySelector<HTMLElement>('[aria-checked="true"]') ?? pop?.querySelector<HTMLElement>("button"))?.focus();
  });

  function onKeydown(e: KeyboardEvent): void {
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      open = false;
      trigger?.focus();
      return;
    }
    const step = e.key === "ArrowRight" || e.key === "ArrowDown" ? 1 : e.key === "ArrowLeft" || e.key === "ArrowUp" ? -1 : 0;
    // In a box to type in, the arrows belong to it.
    if (!step || !pop || (e.target instanceof HTMLInputElement && e.target.type !== "checkbox")) return;
    const items = [...pop.querySelectorAll<HTMLElement>("button:not(:disabled)")];
    e.preventDefault();
    items[(items.indexOf(document.activeElement as HTMLElement) + step + items.length) % items.length]?.focus();
  }
</script>

<span class="pop-anchor">
  <button type="button" class={kind} class:on={open} bind:this={trigger} aria-label={label} aria-haspopup="dialog" aria-expanded={open} {title} {disabled} onclick={() => (open = !open)}>{@render button()}</button>
  {#if open}
    <!-- svelte-ignore a11y_interactive_supports_focus -->
    <div class="floating pop-panel {panel}" role="dialog" aria-label={label} bind:this={pop} use:floating={{ maxHeight, onAway: () => (open = false) }} onkeydown={onKeydown} out:leave>
      {@render children()}
    </div>
  {/if}
</span>
