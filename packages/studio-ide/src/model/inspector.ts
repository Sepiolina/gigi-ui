import {
  BUILTIN_DESCRIPTORS,
  type DescriptorCatalog,
  type PropDescriptor,
} from "@gembarq/ir-types";
import type { BehaviorView, PropView, ViewModel, WidgetView } from "@gembarq/ir-types/edit";

/** One editable prop row in the Inspector. */
export interface PropRow {
  readonly name: string;
  /** Current expression source, or `null` if the prop is not written. */
  readonly exprSrc: string | null;
  /** Declared type from the descriptor (`String`, `Int`, `Expr<Bool>`, …), if known. */
  readonly ty?: string;
  readonly required: boolean;
  /** Descriptor default rendered as source, for the placeholder. */
  readonly placeholder?: string;
  /** The prop is not in the descriptor (the checker reports it). */
  readonly unknown: boolean;
}

function placeholder(d: PropDescriptor): string | undefined {
  if (d.default === null || d.default === undefined) return undefined;
  return typeof d.default === "string" ? JSON.stringify(d.default) : String(d.default);
}

function rows(
  written: readonly PropView[],
  declared: Readonly<Record<string, PropDescriptor>>,
): PropRow[] {
  const out: PropRow[] = [];
  const seen = new Set<string>();
  for (const p of written) {
    seen.add(p.name);
    const d = declared[p.name];
    const ph = d && placeholder(d);
    out.push({
      name: p.name,
      exprSrc: p.exprSrc,
      ...(d ? { ty: d.ty } : {}),
      required: d?.required ?? false,
      ...(ph !== undefined ? { placeholder: ph } : {}),
      unknown: d === undefined,
    });
  }
  const rest = Object.entries(declared)
    .filter(([name]) => !seen.has(name))
    .sort(([a, da], [b, db]) => Number(db.required) - Number(da.required) || a.localeCompare(b));
  for (const [name, d] of rest) {
    const ph = placeholder(d);
    out.push({ name, exprSrc: null, ty: d.ty, required: d.required, ...(ph !== undefined ? { placeholder: ph } : {}), unknown: false });
  }
  return out;
}

/** Written props first (source order), then the descriptor's other props (required first). */
export function widgetPropRows(w: WidgetView, catalog: DescriptorCatalog = BUILTIN_DESCRIPTORS): PropRow[] {
  const desc = catalog.widgets[w.kind];
  return rows(w.props, { ...catalog.common_widget_props, ...(desc?.props ?? {}) });
}

/** Behavior props from the behavior descriptor. */
export function behaviorPropRows(b: BehaviorView, catalog: DescriptorCatalog = BUILTIN_DESCRIPTORS): PropRow[] {
  return rows(b.props, catalog.behaviors[b.kind]?.props ?? {});
}

/** Behavior kinds allowed in a scope (`"app"` or a station). */
export function behaviorKinds(scope: "app" | "station", catalog: DescriptorCatalog = BUILTIN_DESCRIPTORS): string[] {
  return Object.values(catalog.behaviors)
    .filter((b) => b.scopes.includes(scope))
    .map((b) => b.kind)
    .sort();
}

/** Choices for a global field's `writable_by` list: `@app` then every station. */
export function writableByOptions(view: ViewModel): string[] {
  return ["@app", ...view.stations.map((s) => s.name)];
}

/** A valid identifier for new fields and behaviors (same rule as the lexer's `IDENT`). */
export function isIdentifier(s: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(s);
}

/**
 * Splits Inspector rows into the ones shown up front (written, required or in `main`) and the
 * ones folded under "More", keeping each list's order.
 */
export function splitPropRows(rows: readonly PropRow[], main: readonly string[]): { main: PropRow[]; more: PropRow[] } {
  const up: PropRow[] = [];
  const more: PropRow[] = [];
  for (const r of rows) (r.exprSrc !== null || r.required || main.includes(r.name) ? up : more).push(r);
  return { main: up, more };
}
