/**
 * What the made-up data of an app is made of (A-73): the rows of its REST resources and record
 * stores with the fields the app expects in them, its folders and its settings.
 */
import type { IrApi, IrApp, IrBehavior, IrConfigField, IrEndpoint, IrTy } from "@gembarq/ir-types";
import type { MockCollection, MockScenarioFile } from "@gembarq/mock-sim";
import { recordRowType, sampleWireValue } from "@gembarq/runtime-core";
import { typeWords, wireOf } from "./fits.js";

export type Row = Readonly<Record<string, unknown>>;

/** The fields a row has, and how they are written. */
export interface RowType {
  readonly ty: IrTy;
  readonly jsonCase: string | null | undefined;
}

/** A column of a table of rows. */
export interface ColumnType {
  /** The name in the data. */
  readonly name: string;
  readonly ty: IrTy;
  /** The type without "may be empty". */
  readonly base: IrTy;
  readonly optional: boolean;
  /** The values to pick from. */
  readonly choices: readonly string[] | null;
  /** What goes in, for the tip: "a whole number". */
  readonly words: string | null;
}

/** Follows names of types, and "may be empty". */
export function baseType(ty: IrTy, ir: IrApp): IrTy {
  if (ty.k === "opt") return baseType(ty.of, ir);
  if (ty.k === "type_ref") return ir.types[ty.id] ? baseType(ir.types[ty.id]!.ty, ir) : ty;
  return ty;
}

/** A field with this name and type, as a cell of a table or a line of a form is typed. */
export function columnType(ir: IrApp, name: string, ty: IrTy): ColumnType {
  const base = baseType(ty, ir);
  return { name, ty, base, optional: ty.k === "opt", choices: base.k === "enum" ? (ir.enums[base.id]?.variants.map((v) => v.wire) ?? null) : null, words: typeWords(ty, ir) };
}

export function columnTypes(ir: IrApp, row: RowType): readonly ColumnType[] {
  const rec = baseType(row.ty, ir);
  return rec.k === "record" ? rec.fields.map((f) => columnType(ir, wireOf(f, row.jsonCase), f.ty)) : [];
}

/** A setting of the app, as a cell of a table is typed. */
export const settingColumn = (ir: IrApp, c: IrConfigField): ColumnType => columnType(ir, c.key, c.ty);

/** `/orders/{id}` as a pattern for addresses. */
function pathPattern(e: IrEndpoint): RegExp {
  const text = e.path.map((s) => (s.seg === "lit" ? s.text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") : "[^/]+")).join("").replace(/\/$/, "");
  return new RegExp(`^${text}/?$`);
}

/** What a request does to a collection of rows; `null` when the rows do not answer it. */
export function roleOf(e: IrEndpoint, c: MockCollection): "list" | "add" | "read" | "change" | "delete" | null {
  const base = c.path.replace(/\/$/, "");
  const at = pathPattern(e);
  if (at.test(base)) return e.method === "GET" ? "list" : e.method === "POST" ? "add" : null;
  if (!at.test(`${base}/\u0001`)) return null;
  return e.method === "GET" ? "read" : e.method === "DELETE" ? "delete" : e.method === "PUT" || e.method === "PATCH" ? "change" : null;
}

/** The requests that some case answers with these rows. */
export function usersOf(ir: IrApp, file: MockScenarioFile, name: string): readonly { readonly api: IrApi; readonly e: IrEndpoint }[] {
  const uses = new Set(Object.values(file.scenarios).flatMap((sc) => Object.entries(sc).filter(([, rules]) => rules.some((r) => r.collection === name)).map(([k]) => k)));
  return ir.apis.flatMap((api) => api.endpoints.filter((e) => e.method !== "SSE" && [`${api.name}.${e.name}`, `${api.name}.*`, "*"].some((k) => uses.has(k))).map((e) => ({ api, e })));
}

/** What a row of a collection must have, from the requests that read it; `null` if none says so. */
export function collectionRowType(ir: IrApp, file: MockScenarioFile, name: string): RowType | null {
  const c = file.collections?.[name];
  if (!c) return null;
  const from = (users: readonly { readonly api: IrApi; readonly e: IrEndpoint }[]): RowType | null => {
    let single: RowType | null = null;
    for (const { api, e } of users) {
      const role = roleOf(e, c);
      if (role === null || role === "delete") continue;
      let ty = baseType(e.response, ir);
      if (role === "list" && c.answer) {
        const at = Object.entries(c.answer).find(([, v]) => v === "$rows")?.[0];
        const field = ty.k === "record" ? ty.fields.find((f) => wireOf(f, api.json_case) === at || f.name === at) : undefined;
        if (!field) continue;
        ty = baseType(field.ty, ir);
      }
      if (role === "list") {
        const row = ty.k === "list" ? baseType(ty.of, ir) : null;
        if (row?.k === "record") return { ty: row, jsonCase: api.json_case };
      } else if (ty.k === "record") single ??= { ty, jsonCase: api.json_case };
    }
    return single;
  };
  // Before a case uses the rows, the address tells whose they are.
  return from(usersOf(ir, file, name)) ?? from(ir.apis.flatMap((api) => api.endpoints.filter((e) => e.method !== "SSE").map((e) => ({ api, e }))));
}

/** New rows of this collection get a number, not a text, as their key. */
export function isNumbered(ir: IrApp, file: MockScenarioFile, name: string): boolean {
  const type = collectionRowType(ir, file, name);
  const key = file.collections?.[name]?.key ?? "id";
  return type !== null && columnTypes(ir, type).some((c) => c.name === key && c.base.k === "int");
}

/**
 * Fields that a new row would not have although the app needs them in the answer: the app does not
 * send them, and the collection's `new` does not add them. With a value for each.
 */
export function newRowGaps(ir: IrApp, file: MockScenarioFile, name: string): Row {
  const c = file.collections?.[name];
  const type = collectionRowType(ir, file, name);
  if (!c || !type) return {};
  const out: Record<string, unknown> = {};
  for (const { api, e } of usersOf(ir, file, name)) {
    if (roleOf(e, c) !== "add") continue;
    const sent = new Set(e.params.filter((p) => p.kind === "body" || p.kind === "part").flatMap((p) => {
      const rec = baseType(p.ty, ir);
      return rec.k === "record" ? rec.fields.map((f) => wireOf(f, api.json_case)) : [p.wire ?? p.name];
    }));
    for (const col of columnTypes(ir, type)) {
      if (col.optional || sent.has(col.name) || col.name === (c.key ?? "id") || Object.hasOwn(c.new ?? {}, col.name)) continue;
      out[col.name] = col.base.k === "timestamp" ? "$now" : sampleWireValue(col.ty, ir, type.jsonCase, col.name);
    }
  }
  return out;
}

const behaviorsOf = (ir: IrApp): readonly { readonly b: IrBehavior; readonly listTy: IrTy | null }[] => {
  const rows = (b: IrBehavior, locals: readonly { readonly ty: IrTy }[]): IrTy | null => {
    const place = b.binds?.["rows"];
    return !place ? null : ((place.scope === "global" ? ir.globals : locals)[place.slot]?.ty ?? null);
  };
  return [...ir.app_scope.behaviors.map((b) => ({ b, listTy: rows(b, []) })), ...ir.stations.flatMap((s) => s.behaviors.map((b) => ({ b, listTy: rows(b, s.locals) })))];
};

/** The text of a prop that is written out, or `null`. */
export const textProp = (b: IrBehavior, name: string): string | null => {
  const e = b.props[name];
  return e?.op === "string" && e.value !== "" ? e.value : null;
};

/** The record files the app keeps, with the type of their rows. */
export function recordFiles(ir: IrApp): ReadonlyMap<string, RowType | null> {
  const out = new Map<string, RowType | null>();
  for (const { b, listTy } of behaviorsOf(ir)) {
    const file = b.kind === "RecordStore" ? textProp(b, "file") : null;
    const ty = recordRowType(listTy, ir);
    if (file !== null && !out.get(file)) out.set(file, ty ? { ty, jsonCase: null } : null);
  }
  return out;
}

/** The folders the app looks in, with the files it wants from each (`*.csv;*.log`). */
export function appFolders(ir: IrApp): ReadonlyMap<string, string> {
  const out = new Map<string, string>();
  for (const { b } of behaviorsOf(ir)) {
    const folder = b.kind === "Folder" ? textProp(b, "folder") : null;
    if (folder !== null && !out.get(folder)) out.set(folder, textProp(b, "pattern") ?? "");
  }
  return out;
}

/** The app asks for files that somebody picks. */
export const picksFiles = (ir: IrApp): boolean => behaviorsOf(ir).some(({ b }) => b.kind === "FilePicker");

/** A row with every field, as the app reads it. */
export function sampleRow(ir: IrApp, type: RowType, n: number): Row {
  const v = sampleWireValue(type.ty, ir, type.jsonCase, "row", n);
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Row) : {};
}
