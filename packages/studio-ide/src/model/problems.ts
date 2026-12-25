/**
 * Problems shown where they are (A-33): each diagnostic is placed on the innermost node the
 * visual panes draw (widget, event, Event Sheet row, field, behavior, station) whose span holds
 * the diagnostic's start. The canvas and the sheet put a red dot there; the outline shows counts
 * per station.
 */
import { tr } from "../i18n/index.js";
import type { DiagnosticView, Span, StmtView, ViewModel, WidgetView } from "@gembarq/ir-types/edit";

export interface ProblemCount {
  readonly errors: number;
  readonly warnings: number;
}

export interface PlacedProblems {
  /** Diagnostics by the node path they were placed on. */
  readonly byPath: ReadonlyMap<string, readonly DiagnosticView[]>;
  /** Counts per station name (everything inside the station block). */
  readonly byStation: ReadonlyMap<string, ProblemCount>;
}

interface Placeable {
  readonly path: string;
  readonly span: Span;
  readonly station: string | null;
}

export const NO_PROBLEMS: PlacedProblems = { byPath: new Map(), byStation: new Map() };

export function isError(d: DiagnosticView): boolean {
  return d.severity !== "warning";
}

function collect(view: ViewModel): Placeable[] {
  const out: Placeable[] = [];
  const push = (path: string, span: Span, station: string | null): void => void out.push({ path, span, station });
  const stmts = (list: readonly StmtView[], station: string | null): void => {
    for (const s of list) {
      push(s.node.path, s.span, station);
      if (s.body) stmts(s.body, station);
      for (const b of [...(s.branches ?? []), ...(s.arms ?? [])]) {
        push(b.node.path, b.span, station);
        stmts(b.body, station);
      }
    }
  };
  const widgets = (list: readonly WidgetView[], station: string): void => {
    for (const w of list) {
      push(w.node.path, w.span, station);
      widgets(w.children, station);
    }
  };
  for (const f of [...view.globals, ...view.config]) push(f.node.path, f.span, null);
  for (const b of view.behaviors) push(b.node.path, b.span, null);
  for (const e of view.events) {
    push(e.node.path, e.span, null);
    stmts(e.body, null);
  }
  for (const st of view.stations) {
    push(st.node.path, st.span, st.name);
    for (const f of st.locals) push(f.node.path, f.span, st.name);
    for (const b of st.behaviors) push(b.node.path, b.span, st.name);
    widgets(st.widgets, st.name);
    for (const e of st.events) {
      push(e.node.path, e.span, st.name);
      stmts(e.body, st.name);
    }
  }
  return out;
}

/** Places `diagnostics` on the nodes of `view`. Diagnostics outside every node stay unplaced. */
export function placeProblems(view: ViewModel, diagnostics: readonly DiagnosticView[]): PlacedProblems {
  if (diagnostics.length === 0) return NO_PROBLEMS;
  const nodes = collect(view);
  const byPath = new Map<string, DiagnosticView[]>();
  const byStation = new Map<string, { errors: number; warnings: number }>();
  for (const d of diagnostics) {
    const at = d.span.from;
    let best: Placeable | null = null;
    for (const n of nodes) {
      if (at < n.span.from || at > n.span.to || (at === n.span.to && n.span.to > n.span.from)) continue;
      if (!best || n.span.to - n.span.from < best.span.to - best.span.from) best = n;
    }
    if (!best) continue;
    const list = byPath.get(best.path);
    if (list) list.push(d);
    else byPath.set(best.path, [d]);
    if (best.station !== null) {
      const c = byStation.get(best.station) ?? { errors: 0, warnings: 0 };
      if (isError(d)) c.errors++;
      else c.warnings++;
      byStation.set(best.station, c);
    }
  }
  return { byPath, byStation };
}

/** `2 errors, 1 warning` (for labels and tooltips). */
export function countLabel(c: ProblemCount): string {
  const parts: string[] = [];
  if (c.errors) parts.push(c.errors === 1 ? tr("1 error") : tr("{1} errors", c.errors));
  if (c.warnings) parts.push(c.warnings === 1 ? tr("1 warning") : tr("{1} warnings", c.warnings));
  return parts.join(", ") || tr("No problems");
}

export function countOf(list: readonly DiagnosticView[]): ProblemCount {
  const errors = list.filter(isError).length;
  return { errors, warnings: list.length - errors };
}
