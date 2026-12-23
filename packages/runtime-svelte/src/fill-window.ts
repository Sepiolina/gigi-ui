import type { RuntimeValue } from "@gembarq/runtime-core";
import { enumVariantLower } from "./widget-utils.js";

/**
 * Heights that follow the window (A-56), so one layout suits a small panel PC and a large screen:
 * the rest of the window, a share of it, or a fixed number of pixels.
 */
export type HeightRule = { readonly px: number } | { readonly share: number | null };

/** Share of the window's height for a `Size` value; `null` fills what is left of the window. */
export function windowShare(size: RuntimeValue | undefined): number | null {
  return { small: 1 / 3, medium: 1 / 2, large: 3 / 4, giant: 1 }[enumVariantLower(size, "")] ?? null;
}

const SMALLEST = 200;

/**
 * Height in pixels in a window `windowHeight` tall, `rest` of which other things take. Where
 * little is left, a filling widget gets half the window and the page scrolls.
 */
export function heightFor(share: number | null, windowHeight: number, rest: number): number {
  const wanted = share === null ? Math.max(windowHeight - rest, windowHeight / 2) : windowHeight * share;
  return Math.max(SMALLEST, Math.floor(wanted));
}

/**
 * Keeps `--gembarq-fill` on `node` at the height the rule asks for, whenever the window or
 * anything else on the screen changes size. The app's area is the element marked
 * `data-gembarq-window` around it, or else the browser window.
 */
export function fillWindow(node: HTMLElement, rule: HeightRule): { update(rule: HeightRule): void; destroy(): void } {
  const area = node.closest<HTMLElement>("[data-gembarq-window]") ?? document.documentElement;
  const root = node.closest<HTMLElement>(".gembarq-root");
  let now = 0;
  let frame = 0;

  function apply(): void {
    let px: number;
    if ("px" in rule) px = rule.px;
    else {
      const windowHeight = area.clientHeight;
      // Not laid out: a tab that is not open, or a test without a layout.
      if (windowHeight === 0 || node.getClientRects().length === 0) return;
      let rest = 0;
      if (rule.share === null && root) {
        // Made taller than anything beside it, the widget alone decides how tall the page is; what
        // is over then stands above and below it.
        const tall = windowHeight * 20;
        node.style.height = `${tall}px`;
        rest = root.offsetHeight - tall;
        node.style.height = "";
      }
      px = heightFor(rule.share, windowHeight, rest);
    }
    if (px === now) return;
    now = px;
    node.style.setProperty("--gembarq-fill", `${px}px`);
  }

  // In the next frame, because the new height is itself a change of size.
  const later = (): void => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(apply);
  };
  const sizes = new ResizeObserver(later);
  sizes.observe(area);
  sizes.observe(node);
  const page = root?.querySelector(":scope > main");
  if (page) sizes.observe(page);
  apply();

  return {
    update(next) {
      rule = next;
      apply();
    },
    destroy() {
      cancelAnimationFrame(frame);
      sizes.disconnect();
    },
  };
}
