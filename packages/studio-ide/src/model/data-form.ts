/** Data of a request or an answer as a form (A-74): what shape it has, and the fields in it. Pure. */
import type { IrApp } from "@gembarq/ir-types";
import { wireOf } from "./fits.js";
import type { Row } from "./made-up-server.js";
import { baseType, columnType, type ColumnType, type RowType } from "./server-data.js";

/** `rows`: records under each other; `list`: plain values; `fields`: one record; `plain`: one value; `text`: nothing a form can show. */
export type Shape = "rows" | "list" | "fields" | "plain" | "text";

const isRecord = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const isPlain = (v: unknown): boolean => typeof v !== "object" || v === null;

/** The shape of the data. What is there counts before what the app expects, so that nothing is hidden. */
export function shapeOf(value: unknown, ir: IrApp | null, type: RowType | null): Shape {
  const base = ir && type ? baseType(type.ty, ir) : null;
  if (Array.isArray(value)) {
    const item = ir && base?.k === "list" ? baseType(base.of, ir) : null;
    if (value.length === 0) return item === null || item.k === "record" ? "rows" : ["list", "map", "any"].includes(item.k) ? "text" : "list";
    return value.every(isRecord) ? "rows" : value.every(isPlain) ? "list" : "text";
  }
  if (isRecord(value)) return "fields";
  if (value !== null && value !== undefined) return typeof value === "string" && /\n/.test(value) ? "text" : "plain";
  return base === null || ["file", "bytes", "any", "map", "unit"].includes(base.k) ? "text" : base.k === "record" ? "fields" : base.k === "list" ? shapeOf([], ir, type) : "plain";
}

export interface FormField {
  /** The name in the data. */
  readonly name: string;
  readonly value: unknown;
  readonly column: ColumnType | undefined;
  readonly type: RowType | null;
  /** It has fields or rows of its own. */
  readonly inside: boolean;
  /** The app does not read it. */
  readonly unused: boolean;
}

/** The fields of a record: those the app expects, then what else is in the data. */
export function fieldsIn(value: unknown, ir: IrApp | null, type: RowType | null): readonly FormField[] {
  const data = isRecord(value) ? value : {};
  const base = ir && type ? baseType(type.ty, ir) : null;
  const known = base?.k === "record" ? base.fields.map((f) => ({ name: Object.hasOwn(data, f.name) && !Object.hasOwn(data, wireOf(f, type!.jsonCase)) ? f.name : wireOf(f, type!.jsonCase), ty: f.ty })) : [];
  const names = new Set(known.map((k) => k.name));
  const inMap = base?.k === "map" ? base.value : null;
  return [
    ...known.map(({ name, ty }): FormField => {
      const column = columnType(ir!, name, ty);
      return { name, value: data[name], column, type: { ty, jsonCase: type!.jsonCase }, inside: data[name] == null ? ["record", "list", "map"].includes(column.base.k) : !isPlain(data[name]), unused: false };
    }),
    ...Object.keys(data).filter((k) => !names.has(k)).map((name): FormField => ({
      name,
      value: data[name],
      column: inMap ? columnType(ir!, name, inMap) : undefined,
      type: inMap ? { ty: inMap, jsonCase: type!.jsonCase } : null,
      inside: !isPlain(data[name]),
      unused: base?.k === "record",
    })),
  ];
}
