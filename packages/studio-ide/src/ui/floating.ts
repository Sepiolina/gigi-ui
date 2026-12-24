/**
 * Panels that open next to something (A-47): pickers, forms and suggestion lists float above the
 * sheet instead of pushing it apart. The panel goes into the browser's top layer where there is
 * one, so no scrolling pane can clip it.
 */
export interface FloatOptions {
  /** What the panel belongs to; the panel's parent element when left out. */
  readonly anchor?: () => HTMLElement | null | undefined;
  /** Called on a press outside the panel and its anchor. */
  readonly onAway?: () => void;
  /** Gap to the anchor in px. */
  readonly gap?: number;
  /** Highest the panel may get in px. */
  readonly maxHeight?: number;
}

/** Svelte action (give the element the class `floating` as well): keeps `node` below its anchor, or above when there is more room there. */
export function floating(node: HTMLElement, options: FloatOptions = {}): { update(o: FloatOptions): void; destroy(): void } {
  let opts = options;
  const anchor = (): HTMLElement | null => opts.anchor?.() ?? node.parentElement;
  node.setAttribute("popover", "manual");
  try {
    node.showPopover?.();
  } catch {
    // Not connected yet, or already open.
  }

  let up: boolean | null = null;

  const place = (): void => {
    const a = anchor();
    if (!a) return;
    const gap = opts.gap ?? 6;
    const margin = 8;
    // An anchor scrolled out of sight counts as sitting at the edge, so the panel stays reachable.
    const box = a.getBoundingClientRect();
    const edge = (y: number): number => Math.max(margin, Math.min(y, window.innerHeight - margin));
    const r = { left: box.left, top: edge(box.top), bottom: edge(box.bottom) };
    const below = window.innerHeight - r.bottom - gap - margin;
    const above = r.top - gap - margin;
    const max = opts.maxHeight ?? 440;
    const want = Math.min(node.scrollHeight || max, max);
    // The panel keeps the side it opened on while that still fits: it must not hop over its anchor
    // each time what is in it grows or shrinks a little (A-63).
    const [here, there] = up ? [above, below] : [below, above];
    if (up === null) up = below < want && above > below;
    else if (here < Math.min(want, 240) && there > here + 80) up = !up;
    const room = Math.max(120, Math.min(max, up ? above : below));
    node.style.maxHeight = `${room}px`;
    node.style.left = `${Math.max(margin, Math.min(r.left, window.innerWidth - node.offsetWidth - margin))}px`;
    node.style.top = up ? "auto" : `${Math.max(margin, r.bottom + gap)}px`;
    node.style.bottom = up ? `${window.innerHeight - r.top + gap}px` : "auto";
    node.dataset["side"] = up ? "top" : "bottom";
  };

  const away = (e: PointerEvent): void => {
    const t = e.target as Node;
    // A list opened from this panel is inside it in the document, even when drawn elsewhere.
    if (node.contains(t) || anchor()?.contains(t)) return;
    opts.onAway?.();
  };

  place();
  const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(place);
  observer?.observe(node);
  window.addEventListener("resize", place);
  document.addEventListener("scroll", place, true);
  document.addEventListener("pointerdown", away, true);
  return {
    update(o) {
      opts = o;
      place();
    },
    destroy() {
      observer?.disconnect();
      window.removeEventListener("resize", place);
      document.removeEventListener("scroll", place, true);
      document.removeEventListener("pointerdown", away, true);
    },
  };
}
