<script lang="ts">
  import { onMount } from "svelte";

  /**
   * A ring around the place a guide's step means (A-53). It only shows the way: clicks go
   * through it. The place is looked up again as the screen changes, so the ring follows along.
   */
  interface Props {
    /** CSS selectors; the first one that is on screen is ringed. */
    point: readonly string[];
  }

  let { point }: Props = $props();
  let ring = $state<HTMLElement | undefined>(undefined);
  let box = $state.raw<{ left: number; top: number; width: number; height: number } | null>(null);
  let inside: Element | null = null;

  function find(): HTMLElement | null {
    for (const sel of point) {
      for (const el of document.querySelectorAll<HTMLElement>(sel)) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < window.innerHeight && !el.matches(":disabled")) return el;
      }
    }
    return null;
  }

  function look(): void {
    const el = find();
    if (!el) {
      if (box) box = null;
      return;
    }
    // Panels such as the action list are in the browser's top layer; the ring goes above them.
    const panel = el.closest("[popover]");
    if (ring && panel !== inside) {
      inside = panel;
      ring.hidePopover?.();
      ring.showPopover?.();
    }
    const r = el.getBoundingClientRect();
    const next = { left: r.left - 4, top: r.top - 4, width: r.width + 8, height: r.height + 8 };
    if (!box || (["left", "top", "width", "height"] as const).some((k) => Math.abs(next[k] - box![k]) > 0.5)) box = next;
  }

  onMount(() => {
    ring?.showPopover?.();
    look();
    const t = setInterval(look, 120);
    return () => clearInterval(t);
  });
</script>

<div
  class="spotlight"
  class:off={!box}
  popover="manual"
  bind:this={ring}
  aria-hidden="true"
  style:left="{box?.left ?? 0}px"
  style:top="{box?.top ?? 0}px"
  style:width="{box?.width ?? 0}px"
  style:height="{box?.height ?? 0}px"
></div>
