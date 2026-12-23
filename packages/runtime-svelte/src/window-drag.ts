import type { WindowFrame } from "@gembarq/host-bridge";

/** Things that take a press themselves, so pressing them never moves the window. */
const TAKES_PRESS = "a, button, input, select, textarea, label, summary, [contenteditable], [role=tab], [role=menu], [role=dialog]";

export interface WindowDragOptions {
  readonly frame: WindowFrame | undefined;
  /** Limits where the window can be grabbed inside the element; everywhere when left out. */
  readonly where?: (e: MouseEvent) => boolean;
}

/** How far the pointer moves before the press counts as a drag, in px. */
const SLOP = 3;

/**
 * Svelte action (A-55): an element moves the window when dragged and maximizes it on a double
 * press. The drag starts with the first movement, not with the press: it hands the pointer to the
 * system, which on Linux would swallow the second press of a double one.
 */
export function windowDrag(node: HTMLElement, options: WindowDragOptions): { update(o: WindowDragOptions): void; destroy(): void } {
  let opts = options;
  let from: { x: number; y: number } | null = null;

  const onDown = (e: MouseEvent): void => {
    from = null;
    if (!opts.frame || e.button !== 0) return;
    if ((e.target as Element | null)?.closest?.(TAKES_PRESS)) return;
    if (opts.where && !opts.where(e)) return;
    // No text gets selected on the way.
    e.preventDefault();
    if (e.detail === 2) opts.frame.toggleMaximize();
    else from = { x: e.screenX, y: e.screenY };
  };
  const onMove = (e: MouseEvent): void => {
    if (!from) return;
    if ((e.buttons & 1) === 0) from = null;
    else if (Math.hypot(e.screenX - from.x, e.screenY - from.y) >= SLOP) {
      from = null;
      opts.frame?.startDrag();
    }
  };
  const onUp = (): void => void (from = null);

  node.addEventListener("mousedown", onDown);
  window.addEventListener("mousemove", onMove, true);
  window.addEventListener("mouseup", onUp, true);
  return {
    update: (o) => void (opts = o),
    destroy: () => {
      node.removeEventListener("mousedown", onDown);
      window.removeEventListener("mousemove", onMove, true);
      window.removeEventListener("mouseup", onUp, true);
    },
  };
}
