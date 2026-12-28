import { getContext, setContext } from "svelte";

/**
 * One layout on every screen (A-58): text, buttons, gaps and fixed heights are written for a common
 * 1366 x 768 screen and drawn a little larger on big screens and a little smaller on small ones.
 */
const BASE = { width: 1366, height: 768 } as const;
/** Never so small that it is hard to read or to press, never larger than useful. */
const LIMITS = { min: 0.9, max: 1.6 } as const;
/** Grows slower than the screen, so a larger screen shows more as well, not only bigger. */
const GROWTH = 0.4;

/** Width in pixels from which `span: { sm, md, lg }` uses `md` and `lg`, as in themes.css. */
export const SPAN_FROM = { md: 1008, lg: 1264 } as const;

/** How large things are drawn in a window of this size; 1 is as written. */
export function screenScale(width: number, height: number): number {
  if (!(width > 0) || !(height > 0)) return 1;
  const room = Math.min(width / BASE.width, height / BASE.height);
  return Math.round(Math.min(LIMITS.max, Math.max(LIMITS.min, room ** GROWTH)) * 100) / 100;
}

/** The app's area: the element marked `data-gembarq-window` around it, or else the browser window. */
export function appArea(node: Element): HTMLElement | null {
  return node.closest<HTMLElement>("[data-gembarq-window]");
}

/** Calls `onScale` with the scale for the window around `node` and its height, now and whenever its size changes. */
export function watchScale(node: Element, onScale: (scale: number, height: number) => void): () => void {
  const area = appArea(node);
  // The outside size: a scroll bar coming and going must not change the scale.
  const read = (): void => onScale(area ? screenScale(area.offsetWidth, area.offsetHeight) : screenScale(innerWidth, innerHeight), area ? area.offsetHeight : innerHeight);
  read();
  if (!area) {
    addEventListener("resize", read);
    return () => removeEventListener("resize", read);
  }
  const sizes = new ResizeObserver(read);
  sizes.observe(area);
  return () => sizes.disconnect();
}

const KEY = Symbol("gembarq-scale");

/** Makes the scale known to the widgets that count in pixels themselves. */
export function provideScale(read: () => number): void {
  setContext(KEY, read);
}

/** The scale of the app this widget is in. Call it while the component is set up. */
export function useScale(): () => number {
  return getContext<(() => number) | undefined>(KEY) ?? (() => 1);
}
