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
  /** The descriptor's one-line help (A-33). */
  readonly doc?: string;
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
      ...(d?.doc ? { doc: d.doc } : {}),
    });
  }
  const rest = Object.entries(declared)
    .filter(([name]) => !seen.has(name))
    .sort(([a, da], [b, db]) => Number(db.required) - Number(da.required) || a.localeCompare(b));
  for (const [name, d] of rest) {
    const ph = placeholder(d);
    out.push({
      name,
      exprSrc: null,
      ty: d.ty,
      required: d.required,
      ...(ph !== undefined ? { placeholder: ph } : {}),
      unknown: false,
      ...(d.doc ? { doc: d.doc } : {}),
    });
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
 * ones folded under "More", keeping each list's order. Empty settings of
 * `main` follow in the order `main` gives, most useful first. Settings in `elsewhere` have a
 * control of their own, so they are always under "More".
 */
export function splitPropRows(rows: readonly PropRow[], main: readonly string[], elsewhere: readonly string[] = []): { main: PropRow[]; more: PropRow[] } {
  const up: PropRow[] = [];
  const more: PropRow[] = [];
  for (const r of rows) (!elsewhere.includes(r.name) && (r.exprSrc !== null || r.required || main.includes(r.name)) ? up : more).push(r);
  const place = (r: PropRow): number => (r.exprSrc === null && !r.required ? main.indexOf(r.name) + 1 : 0);
  return { main: up.sort((a, b) => place(a) - place(b)), more };
}

/** Which settings stand where, by name. */
export interface PropPlaces {
  readonly main: readonly string[];
  readonly more: readonly string[];
}

/**
 * The same settings in the places they had (A-63). {@link splitPropRows} puts written settings first,
 * so a value that is set or cleared would send its row to another place under the pointer. While
 * the author stays on one piece, every row stays where it is; new rows go to the end.
 */
export function keepPlaces(split: { main: PropRow[]; more: PropRow[] }, was: PropPlaces): { main: PropRow[]; more: PropRow[] } {
  const rows = new Map([...split.main, ...split.more].map((r) => [r.name, r]));
  const take = (names: readonly string[]): PropRow[] =>
    names.flatMap((n) => {
      const r = rows.get(n);
      rows.delete(n);
      return r ? [r] : [];
    });
  const main = take(was.main);
  const more = take(was.more);
  const isNew = (r: PropRow): boolean => rows.has(r.name);
  return { main: [...main, ...split.main.filter(isNew)], more: [...more, ...split.more.filter(isNew)] };
}

/** Types offered in the field form's dropdown (A-32); anything else is written as text. */
export const BASIC_FIELD_TYPES = ["String", "Int", "Float", "Bool", "Duration", "Timestamp"] as const;

/** A user type the field form can offer: enums carry their variants for the default value. */
export interface FieldTypeChoice {
  readonly name: string;
  readonly variants?: readonly string[];
}

export function fieldTypeChoices(view: ViewModel): FieldTypeChoice[] {
  return [
    ...view.enums.map((e) => ({ name: e.name, variants: e.variants })),
    ...view.types.map((t) => ({ name: t.name })),
  ];
}

/** Splits `String?` into the base type and the optional flag. */
export function splitFieldType(src: string): { base: string; optional: boolean } {
  const t = src.trim();
  return t.endsWith("?") ? { base: t.slice(0, -1).trim(), optional: true } : { base: t, optional: false };
}

export function joinFieldType(base: string, optional: boolean): string {
  const b = base.trim();
  return b === "" ? "" : optional ? `${b}?` : b;
}

/** A sensible initial value for a new field of this type, or `""` when there is none to offer. */
export function defaultInitial(base: string, optional: boolean, choices: readonly FieldTypeChoice[] = []): string {
  if (optional) return "none";
  switch (base.trim()) {
    case "String": return '""';
    case "Int": return "0";
    case "Float": return "0.0";
    case "Bool": return "false";
    case "Duration": return "0s";
  }
  if (/^List<.+>$/.test(base.trim())) return "[]";
  const en = choices.find((c) => c.name === base.trim() && c.variants?.length);
  return en ? `${en.name}.${en.variants![0]}` : "";
}
