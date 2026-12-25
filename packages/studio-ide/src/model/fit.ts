/**
 * What does not fit on a screen size, in plain words, with a fix that takes one click (A-58). The
 * measuring is `checkFit` in runtime-svelte. Pure: no DOM.
 */
import { listTexts, tr } from "../i18n/index.js";
import type { StationView, WidgetView } from "@gembarq/ir-types/edit";
import type { FitProblem, FitReport } from "@gembarq/runtime-svelte";
import { effectiveSpan, parseSpan, widgetParent, type Breakpoint } from "./canvas.js";
import { pieceTitle, widgetInfo } from "./catalog.js";
import type { PropChange } from "./set-props.js";
import { plainWords, wordsProp } from "./starters.js";
import { screenGroup, setSpanFor } from "./size-setup.js";

export interface FitNote {
  readonly widget: WidgetView;
  readonly text: string;
  /** What a click changes, or `null` when it needs the author. */
  readonly fix: { readonly label: string; readonly widget: WidgetView; readonly changes: readonly PropChange[] } | null;
}

const WORDS: Readonly<Record<FitProblem["problem"], string>> = {
  off: "{1} runs off the side",
  over: "{1} covers what is next to it",
  cut: "{1} has words that do not fit",
  narrow: "{1} is too narrow to type in",
  sideways: "{1} has to be moved sideways to see it all",
};
listTexts(Object.values(WORDS));

/** Columns of the grid `path` stands in, or `null` when it does not stand in one. */
export function gridColumns(parent: WidgetView | null | undefined): number | null {
  if (parent?.kind !== "Grid") return null;
  return Number(/^\d+$/.exec(parent.props.find((p) => p.name === "cols")?.exprSrc ?? "")?.[0] ?? 12);
}

/** The piece as the author knows it: by its words where it has some, or else by its name. */
function called(w: WidgetView): string {
  const prop = wordsProp(w.kind);
  const words = prop ? plainWords(w.props.find((p) => p.name === prop)?.exprSrc ?? "") : null;
  return words ? `${widgetInfo(w.kind).label} “${words}”` : pieceTitle(w);
}

function fixFor(station: StationView, w: WidgetView, screen: Breakpoint): FitNote["fix"] {
  const parent = widgetParent(station, w.node.path)?.parent;
  const cols = gridColumns(parent);
  if (cols !== null) {
    const span = parseSpan(w.props.find((p) => p.name === "span")?.exprSrc);
    if (!span) return null;
    const now = effectiveSpan(screen.width, { sm: cols, ...span });
    const group = screenGroup(screen.width);
    if (now >= cols) return null;
    const exprSrc = setSpanFor({ sm: cols, ...span }, group, Math.min(cols, now * 2));
    return { label: now * 2 >= cols ? tr("Use the whole width here") : tr("Make it wider here"), widget: w, changes: [{ prop: "span", exprSrc }] };
  }
  const src = (name: string): string | null => parent?.props.find((p) => p.name === name)?.exprSrc ?? null;
  if (parent?.kind === "Flex" && !src("direction")?.includes("column") && src("wrap") !== "true") {
    return { label: tr("Let the row wrap"), widget: parent, changes: [{ prop: "wrap", exprSrc: "true" }] };
  }
  return null;
}

/** The problems of one screen for the author; `widgets` maps the ids of the app to its pieces. */
export function fitNotes(report: FitReport, station: StationView, widgets: ReadonlyMap<number, WidgetView>, screen: Breakpoint): FitNote[] {
  const notes = report.problems.flatMap((p): FitNote[] => {
    const widget = widgets.get(p.widgetId);
    return widget ? [{ widget, text: tr(WORDS[p.problem], called(widget)), fix: fixFor(station, widget, screen) }] : [];
  });
  // One button for a fix that helps several pieces, as when a row wraps.
  return notes.map((n, i) => (n.fix && notes.slice(0, i).some((m) => m.fix?.widget === n.fix!.widget) ? { ...n, fix: null } : n));
}

/** One line for the screen: what is wrong, or how much there is to scroll. */
export function fitVerdict(notes: readonly FitNote[], report: FitReport): { readonly ok: boolean; readonly text: string } {
  if (notes.length > 0) return { ok: false, text: notes.length === 1 ? tr("1 thing does not fit") : tr("{1} things do not fit", notes.length) };
  // A few pixels are not worth a word.
  if (report.windows > 1.02) return { ok: true, text: tr("Fits, scrolls down to {1} screens", report.windows.toFixed(1)) };
  return { ok: true, text: tr("Fits") };
}
