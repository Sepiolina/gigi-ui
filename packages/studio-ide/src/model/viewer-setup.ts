/**
 * How a document opens in the PDF viewer (A-56) and whether its bar with buttons shows, as choices
 * in plain words. Its height is in size-setup.ts, with that of other pieces. Pure: no DOM.
 */
import { texts } from "../i18n/index.js";
import type { WidgetView } from "@gembarq/ir-types/edit";
import type { PropChange } from "./set-props.js";
import { changedOnly } from "./size-setup.js";

export interface ViewerChoice {
  /** Source of the setting; `null` is the standard choice, which writes nothing. */
  readonly src: string | null;
  readonly label: string;
  readonly hint: string;
}

export const VIEWER_FITS: readonly ViewerChoice[] = texts(["label", "hint"], [
  { src: null, label: "Automatic", hint: "The whole page where it is readable, the full width on smaller screens" },
  { src: '"width"', label: "Full width", hint: "Always as wide as the viewer" },
  { src: '"page"', label: "Whole page", hint: "Always a whole page" },
]);

/** Settings the panel covers besides the height, so the Inspector leaves them out of its lists. */
export const VIEWER_SETUP_PROPS: readonly string[] = ["fit", "toolbar"];

export interface ViewerSetup {
  /** Source of `fit`; `null` is Automatic. */
  readonly fit: string | null;
  /** The bar with buttons is shown; `null` when it is worked out from values. */
  readonly toolbar: boolean | null;
}

export function readViewerSetup(w: WidgetView): ViewerSetup {
  const src = (name: string): string | null => w.props.find((p) => p.name === name)?.exprSrc ?? null;
  const bar = src("toolbar");
  const fit = src("fit");
  return {
    // "auto" may be written out.
    fit: fit === '"auto"' ? null : fit,
    toolbar: bar === null || bar === "true" ? true : bar === "false" ? false : null,
  };
}

export function setViewerFit(w: WidgetView, src: string | null): PropChange[] {
  return changedOnly(w, [{ prop: "fit", exprSrc: src }]);
}

export function setViewerToolbar(w: WidgetView, shown: boolean): PropChange[] {
  return changedOnly(w, [{ prop: "toolbar", exprSrc: shown ? null : "false" }]);
}
