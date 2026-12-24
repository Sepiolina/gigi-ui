/**
 * How things move in Studio (A-63). What opens, closes or changes place glides there in the same
 * short time, so the eye can follow it. Nothing moves when the computer asks for less motion.
 */
import { cubicOut } from "svelte/easing";
import { fade, fly, slide, type TransitionConfig } from "svelte/transition";

/** How long a change of size or place takes, in ms. `--st-move` in studio.css is the same time. */
export const MOVE_MS = 200;

/** Whether to skip movement: the reader asked for less of it, or the page turned it off. */
export function still(): boolean {
  if (typeof document === "undefined" || document.documentElement.dataset["motion"] === "off") return true;
  return typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** Rows that fold open and shut: a group in the outline, an event in the sheet, a line of help. */
export function fold(node: Element, options: { duration?: number } = {}): TransitionConfig {
  return still() ? { duration: 0 } : slide(node, { duration: options.duration ?? MOVE_MS, easing: cubicOut });
}

/** A message that comes up from the bottom and goes the same way. */
export function rise(node: Element): TransitionConfig {
  return still() ? { duration: 0 } : fly(node, { y: 14, duration: MOVE_MS, easing: cubicOut });
}

/** A dialog or a menu goes away softly instead of vanishing. */
export function leave(node: Element): TransitionConfig {
  return still() ? { duration: 0 } : fade(node, { duration: 110 });
}

/** A panel that opens beside the work: it slides in from the side at its full width. */
export function drawer(node: Element): TransitionConfig {
  return still() ? { duration: 0 } : slide(node, { axis: "x", duration: MOVE_MS, easing: cubicOut });
}

/** Where things stand, by a name that stays the same when they move. */
export type Places = ReadonlyMap<string, { readonly el: HTMLElement; readonly box: DOMRect }>;

export function placesOf(elements: Iterable<HTMLElement>, nameOf: (el: HTMLElement) => string): Places {
  const out = new Map<string, { el: HTMLElement; box: DOMRect }>();
  const seen = new Map<string, number>();
  for (const el of elements) {
    const name = nameOf(el);
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    out.set(`${name}#${n}`, { el, box: el.getBoundingClientRect() });
  }
  return out;
}

/**
 * Lets everything that stands elsewhere than `before` glide from there. For things drawn anew on
 * each change, which Svelte's `animate:` cannot follow. A thing inside another that glides moves
 * with it. `scale` is how large the area is drawn. Returns how long it takes: 0 when nothing moves.
 */
export function glideFrom(before: Places, now: Places, scale = 1): number {
  if (still()) return 0;
  const moved = new Map<HTMLElement, { x: number; y: number }>();
  for (const [name, { el, box }] of now) {
    const was = before.get(name)?.box;
    if (was) moved.set(el, { x: was.left - box.left, y: was.top - box.top });
  }
  let any = false;
  for (const [el, d] of moved) {
    let up = el.parentElement;
    while (up && !moved.has(up)) up = up.parentElement;
    const with_ = up ? moved.get(up)! : { x: 0, y: 0 };
    const x = (d.x - with_.x) / scale;
    const y = (d.y - with_.y) / scale;
    if (Math.abs(x) < 1 && Math.abs(y) < 1) continue;
    any = true;
    el.animate([{ transform: `translate(${x}px, ${y}px)` }, { transform: "none" }], { duration: MOVE_MS, easing: "cubic-bezier(0.3, 0.7, 0.1, 1)" });
  }
  return any ? MOVE_MS : 0;
}
