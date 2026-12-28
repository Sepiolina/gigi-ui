import type { RuntimeValue } from "@gembarq/runtime-core";
import { appArea } from "./scale.js";
import { enumVariantLower } from "./widget-utils.js";

/**
 * Heights that follow the window (A-56), so one layout suits a small panel PC and a large screen:
 * the rest of the window, a share of it, or a fixed number of pixels.
 */
export type HeightRule =
  | { readonly px: number }
  /** `lines`: a table, a log or a list, which is still useful when only a few lines are in view (A-78). */
  | { readonly share: number | null; readonly lines?: boolean };

/** Share of the window's height for a `Size` value; `null` when there is none. */
export function windowShare(size: RuntimeValue | undefined): number | null {
  return { small: 1 / 3, medium: 1 / 2, large: 3 / 4, giant: 1 }[enumVariantLower(size, "")] ?? null;
}

/** In pixels: the titles of a table and four lines. */
const SMALLEST = 200;

/**
 * Height in pixels in a window `windowHeight` tall, `rest` of which other things take. `stacked`
 * filling widgets above each other share what is left. Where little is left, a document or a
 * picture gets half the window, shared too, and the page scrolls. `lines` do with what there is
 * down to {@link SMALLEST}, because they scroll inside themselves: before that, a screen with a
 * form above a table was taller than every window (A-78).
 */
export function heightFor(share: number | null, windowHeight: number, rest: number, stacked = 1, lines = false): number {
  const least = lines ? 0 : windowHeight / 2;
  const wanted = share === null ? Math.max(windowHeight - rest, least) / stacked : windowHeight * share;
  return Math.max(SMALLEST, Math.floor(wanted));
}

interface Filler {
  rule: HeightRule;
  now: number;
}

/** Everything in one app whose height follows the window. They are measured together. */
class FillGroup {
  readonly nodes = new Map<HTMLElement, Filler>();
  private readonly area: HTMLElement;
  private readonly sizes: ResizeObserver;
  private frame = 0;

  constructor(private readonly root: HTMLElement | null, node: HTMLElement) {
    this.area = appArea(node) ?? document.documentElement;
    this.sizes = new ResizeObserver(this.later);
    this.sizes.observe(this.area);
    const page = root?.querySelector(":scope > main");
    if (page) this.sizes.observe(page);
    if (this.area === document.documentElement) addEventListener("resize", this.later);
  }

  // In the next frame, because the new height is itself a change of size.
  private readonly later = (): void => {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.apply());
  };

  add(node: HTMLElement, rule: HeightRule): void {
    this.nodes.set(node, { rule, now: 0 });
    this.sizes.observe(node);
    this.apply();
  }

  remove(node: HTMLElement): void {
    this.nodes.delete(node);
    this.sizes.unobserve(node);
    if (this.nodes.size > 0) return this.later();
    cancelAnimationFrame(this.frame);
    this.sizes.disconnect();
    removeEventListener("resize", this.later);
    groups.delete(this.root ?? node);
  }

  apply(): void {
    const windowHeight = this.area.clientHeight;
    // Not laid out: a tab that is not open, or a test without a layout.
    const shown = [...this.nodes].filter(([node, f]) => "px" in f.rule || (windowHeight > 0 && node.getClientRects().length > 0));
    const filling = this.root ? shown.filter(([, f]) => "share" in f.rule && f.rule.share === null).map(([node]) => node) : [];
    const rests = this.measure(filling, windowHeight * 20);
    for (const [node, f] of shown) {
      const px = "px" in f.rule ? f.rule.px : heightFor(f.rule.share, windowHeight, rests.get(node) ?? 0, rests.stacked, f.rule.lines);
      if (px === f.now) continue;
      f.now = px;
      node.style.setProperty("--gembarq-fill", `${px}px`);
    }
  }

  /**
   * What stands above and below each filling widget. Made taller than anything beside it, a widget
   * alone decides how tall the page is; with all of them that tall, the page also says how many
   * stand above each other.
   */
  private measure(nodes: readonly HTMLElement[], tall: number): Map<HTMLElement, number> & { stacked: number } {
    const rests = Object.assign(new Map<HTMLElement, number>(), { stacked: 1 });
    if (nodes.length === 0 || !this.root) return rests;
    if (nodes.length > 1) {
      for (const n of nodes) n.style.height = `${tall}px`;
      rests.stacked = Math.max(1, Math.floor(this.root.offsetHeight / tall));
      for (const n of nodes) n.style.height = "0px";
    }
    for (const n of nodes) {
      n.style.height = `${tall}px`;
      rests.set(n, this.root.offsetHeight - tall);
      n.style.height = "0px";
    }
    for (const n of nodes) n.style.height = "";
    return rests;
  }
}

const groups = new WeakMap<HTMLElement, FillGroup>();

/**
 * Keeps `--gembarq-fill` on `node` at the height the rule asks for, whenever the window or
 * anything else on the screen changes size. The app's area is the element marked
 * `data-gembarq-window` around it, or else the browser window.
 */
export function fillWindow(node: HTMLElement, rule: HeightRule): { update(rule: HeightRule): void; destroy(): void } {
  const root = node.closest<HTMLElement>(".gembarq-root");
  const group = groups.get(root ?? node) ?? new FillGroup(root, node);
  groups.set(root ?? node, group);
  group.add(node, rule);
  return {
    update(next) {
      const f = group.nodes.get(node);
      if (f) f.rule = next;
      group.apply();
    },
    destroy: () => group.remove(node),
  };
}
