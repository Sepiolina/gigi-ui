/**
 * How the PDF viewer (A-56) is set up in Studio: its height, how a document opens and the bar with
 * buttons, as choices in plain words. Pure: no DOM.
 */
import type { WidgetView } from "@gembarq/ir-types/edit";
import type { PropChange } from "./set-props.js";

export interface ViewerChoice {
  /** Source of the setting; `null` is the standard choice, which writes nothing. */
  readonly src: string | null;
  readonly label: string;
  readonly hint: string;
}

/** Heights that follow the window. `share` is how much of it the picture on the button shows. */
export const VIEWER_HEIGHTS: readonly (ViewerChoice & { readonly share: number | null })[] = [
  { src: null, label: "Fill", hint: "Takes what is left of the window, on every screen", share: null },
  { src: "Size.Small", label: "Third", hint: "A third of the window", share: 1 / 3 },
  { src: "Size.Medium", label: "Half", hint: "Half of the window", share: 1 / 2 },
  { src: "Size.Large", label: "Most", hint: "Three quarters of the window", share: 3 / 4 },
  { src: "Size.Giant", label: "Whole", hint: "As tall as the window", share: 1 },
];

export const VIEWER_FITS: readonly ViewerChoice[] = [
  { src: null, label: "Automatic", hint: "The whole page where it is readable, the full width on smaller screens" },
  { src: '"width"', label: "Full width", hint: "Always as wide as the viewer" },
  { src: '"page"', label: "Whole page", hint: "Always a whole page" },
];

/** Lowest and highest fixed height that can be set by dragging or typing, in pixels. */
export const HEIGHT_LIMITS = { min: 160, max: 4000 } as const;

/** Settings the panel covers, so the Inspector leaves them out of its first list. */
export const VIEWER_SETUP_PROPS: readonly string[] = ["size", "height", "fit", "toolbar"];

/** Pieces whose `height` can be dragged on the canvas. */
export const DRAG_HEIGHT: ReadonlySet<string> = new Set(["PdfView"]);

export interface ViewerSetup {
  /** The height in use: a choice of {@link VIEWER_HEIGHTS}, pixels, or worked out from values. */
  readonly height: { readonly kind: "choice"; readonly src: string | null } | { readonly kind: "px"; readonly px: number } | { readonly kind: "custom"; readonly src: string };
  /** Source of `fit`; `null` is Automatic. */
  readonly fit: string | null;
  /** The bar with buttons is shown; `null` when it is worked out from values. */
  readonly toolbar: boolean | null;
}

const srcOf = (w: WidgetView, name: string): string | null => w.props.find((p) => p.name === name)?.exprSrc ?? null;

export function readViewerSetup(w: WidgetView): ViewerSetup {
  const height = srcOf(w, "height");
  const size = srcOf(w, "size");
  const bar = srcOf(w, "toolbar");
  const fit = srcOf(w, "fit");
  return {
    height:
      height !== null
        ? /^\d+$/.test(height)
          ? { kind: "px", px: Number(height) }
          : { kind: "custom", src: height }
        : size !== null && !VIEWER_HEIGHTS.some((h) => h.src === size)
          ? { kind: "custom", src: size }
          : { kind: "choice", src: size },
    // "auto" may be written out.
    fit: fit === '"auto"' ? null : fit,
    toolbar: bar === null || bar === "true" ? true : bar === "false" ? false : null,
  };
}

/** Only the settings that really change. */
function changes(w: WidgetView, wanted: readonly PropChange[]): PropChange[] {
  return wanted.filter((c) => srcOf(w, c.prop) !== c.exprSrc);
}

/** A height that follows the window. A fixed one goes away, because it would win. */
export function setViewerSize(w: WidgetView, src: string | null): PropChange[] {
  return changes(w, [
    { prop: "size", exprSrc: src },
    { prop: "height", exprSrc: null },
  ]);
}

/** A fixed height in pixels, kept within reason. */
export function setViewerHeight(w: WidgetView, px: number): PropChange[] {
  if (!Number.isFinite(px)) return [];
  const height = Math.min(HEIGHT_LIMITS.max, Math.max(HEIGHT_LIMITS.min, Math.round(px)));
  return changes(w, [
    { prop: "height", exprSrc: String(height) },
    { prop: "size", exprSrc: null },
  ]);
}

export function setViewerFit(w: WidgetView, src: string | null): PropChange[] {
  return changes(w, [{ prop: "fit", exprSrc: src }]);
}

export function setViewerToolbar(w: WidgetView, shown: boolean): PropChange[] {
  return changes(w, [{ prop: "toolbar", exprSrc: shown ? null : "false" }]);
}
