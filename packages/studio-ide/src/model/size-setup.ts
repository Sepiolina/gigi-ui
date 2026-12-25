/**
 * How large a piece is on small and large screens (A-58), as choices in plain words: its width for
 * each group of screens, and a height that follows the window. Pure: no DOM.
 */
import { texts, tr } from "../i18n/index.js";
import type { WidgetView } from "@gembarq/ir-types/edit";
import { effectiveSpan, SPAN_FROM, type SpanValue } from "./canvas.js";
import type { PropChange } from "./set-props.js";

const srcOf = (w: WidgetView, name: string): string | null => w.props.find((p) => p.name === name)?.exprSrc ?? null;

/** Only the settings that really change. */
export function changedOnly(w: WidgetView, wanted: readonly PropChange[]): PropChange[] {
  return wanted.filter((c) => srcOf(w, c.prop) !== c.exprSrc);
}

// ---- height -------------------------------------------------------------------------------------

export interface HeightChoice {
  readonly id: "own" | "fill" | "small" | "medium" | "large" | "giant";
  readonly label: string;
  readonly hint: string;
  /** How much of the window the picture on the button shows; `null` when it says nothing. */
  readonly share: number | null;
}

const FOLLOWING: readonly HeightChoice[] = texts(["label", "hint"], [
  { id: "fill", label: "Fill", hint: "Takes what is left of the window, on every screen", share: null },
  { id: "small", label: "Third", hint: "A third of the window", share: 1 / 3 },
  { id: "medium", label: "Half", hint: "Half of the window", share: 1 / 2 },
  { id: "large", label: "Most", hint: "Three quarters of the window", share: 3 / 4 },
  { id: "giant", label: "Whole", hint: "As tall as the window", share: 1 },
]);

/** What a piece does when no height is chosen. A PDF viewer fills the window then. */
const OWN: Readonly<Record<string, string>> = texts("all", {
  DataTable: "About nine rows, longer lists scroll",
  LogView: "About twelve lines, longer logs scroll",
  FileList: "About five files, longer lists scroll",
  FileView: "About twelve lines, longer files scroll",
  Image: "As tall as the picture",
});

/** Pieces whose height can be chosen, or dragged on the canvas. */
export const TALL_PIECES: ReadonlySet<string> = new Set(["PdfView", ...Object.keys(OWN)]);

/** The heights a piece can have, for the buttons. */
export function heightChoices(kind: string): readonly HeightChoice[] {
  const own = OWN[kind];
  return own ? [{ id: "own", label: tr("Normal"), hint: own, share: null }, ...FOLLOWING] : FOLLOWING;
}

/** Lowest and highest fixed height that can be set by dragging or typing, in pixels. */
export function heightLimits(kind: string): { readonly min: number; readonly max: number } {
  return { min: kind === "PdfView" ? 160 : kind === "Image" ? 40 : 100, max: 4000 };
}

/** The height in use: a choice, pixels, or worked out from values. */
export type HeightNow = { readonly kind: "choice"; readonly id: HeightChoice["id"] } | { readonly kind: "px"; readonly px: number } | { readonly kind: "custom"; readonly src: string };

const SIZES: Readonly<Record<string, HeightChoice["id"]>> = { "Size.Small": "small", "Size.Medium": "medium", "Size.Large": "large", "Size.Giant": "giant" };

export function readHeight(w: WidgetView): HeightNow {
  const height = srcOf(w, "height");
  if (height !== null) return /^\d+$/.test(height) ? { kind: "px", px: Number(height) } : { kind: "custom", src: height };
  const size = srcOf(w, "size");
  if (size !== null) return SIZES[size] ? { kind: "choice", id: SIZES[size] } : { kind: "custom", src: size };
  const fill = srcOf(w, "fill");
  if (fill !== null && fill !== "true" && fill !== "false") return { kind: "custom", src: fill };
  return { kind: "choice", id: fill === "true" || !(w.kind in OWN) ? "fill" : "own" };
}

/** Only one of `height`, `size` and `fill` is ever written, so what is written is what happens. */
function heightProps(w: WidgetView, set: Readonly<Partial<Record<"height" | "size" | "fill", string>>>): PropChange[] {
  const names = w.kind in OWN ? (["height", "size", "fill"] as const) : (["height", "size"] as const);
  // The new one first: a step in between never leaves the piece without the height it had.
  const wanted = names.map((prop) => ({ prop, exprSrc: set[prop] ?? null })).sort((a, b) => Number(a.exprSrc === null) - Number(b.exprSrc === null));
  return changedOnly(w, wanted);
}

export function setHeightChoice(w: WidgetView, id: HeightChoice["id"]): PropChange[] {
  if (id === "own") return heightProps(w, {});
  if (id === "fill") return heightProps(w, w.kind in OWN ? { fill: "true" } : {});
  return heightProps(w, { size: Object.keys(SIZES).find((s) => SIZES[s] === id)! });
}

/** A fixed height in pixels, kept within reason. */
export function setHeight(w: WidgetView, px: number): PropChange[] {
  if (!Number.isFinite(px)) return [];
  const { min, max } = heightLimits(w.kind);
  return heightProps(w, { height: String(Math.min(max, Math.max(min, Math.round(px)))) });
}

// ---- width --------------------------------------------------------------------------------------

export interface ScreenGroup {
  readonly key: "sm" | "md" | "lg";
  readonly label: string;
  readonly hint: string;
}

/** The three groups of screens a width can be set for, as `span: { sm, md, lg }` has them. */
export const SCREEN_GROUPS: readonly ScreenGroup[] = texts(["label", "hint"], [
  { key: "sm", label: "Small", hint: "Narrower than 1024, such as 800 × 600" },
  { key: "md", label: "Medium", hint: "1024 wide, such as 1024 × 768, and upright screens" },
  { key: "lg", label: "Large", hint: "1280 wide and more" },
]);

/** The group a window of this width is in. */
export function screenGroup(width: number): ScreenGroup["key"] {
  return width >= SPAN_FROM.lg ? "lg" : width >= SPAN_FROM.md ? "md" : "sm";
}

export interface WidthChoice {
  readonly label: string;
  readonly name: string;
  readonly cols: number;
}

/** Widths that come out even in a grid with `cols` columns. */
export function widthChoices(cols: number): readonly WidthChoice[] {
  const parts: readonly [string, string, number][] = [
    ["¼", tr("A quarter"), 1 / 4],
    ["⅓", tr("A third"), 1 / 3],
    ["½", tr("Half"), 1 / 2],
    ["⅔", tr("Two thirds"), 2 / 3],
    ["¾", tr("Three quarters"), 3 / 4],
    [tr("All"), tr("The whole width"), 1],
  ];
  return parts.map(([label, name, f]) => ({ label, name, cols: Math.round(cols * f * 1000) / 1000 })).filter((c) => Number.isInteger(c.cols));
}

/** Source for `span` with another width on one group of screens; the others keep theirs. */
export function setSpanFor(span: SpanValue, group: ScreenGroup["key"], cols: number): string {
  const at = { sm: effectiveSpan(0, span), md: effectiveSpan(SPAN_FROM.md, span), lg: effectiveSpan(SPAN_FROM.lg, span), [group]: cols };
  if (at.sm === at.md && at.md === at.lg) return String(at.sm);
  return `{ sm: ${at.sm}${at.md !== at.sm ? `, md: ${at.md}` : ""}${at.lg !== at.md ? `, lg: ${at.lg}` : ""} }`;
}

/** Settings the size panel covers, so the Inspector leaves them out of its lists. */
export const HEIGHT_PROPS: readonly string[] = ["size", "height", "fill"];
