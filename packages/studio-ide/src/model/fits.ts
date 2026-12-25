/**
 * Whether made-up data fits what the app expects, in plain words (A-73). `decodeWireValue` in the
 * runtime decides the same for the running app but stops at the first fault; a test holds the two
 * together.
 */
import type { IrApp, IrRecordField, IrTy } from "@gembarq/ir-types";
import { applyJsonCase, decodeWireValue, sampleWireValue } from "@gembarq/runtime-core";
import { tr } from "../i18n/index.js";

/** One place in the data that the app cannot read. */
export interface Misfit {
  /** Names and numbers that lead there; `[]` for the whole value. */
  readonly at: readonly (string | number)[];
  readonly text: string;
  /** A field the app needs is not there at all. */
  readonly missing: boolean;
  /** A value that fits there, as near to the one that is there as can be. */
  readonly better: unknown;
  /** The field has another name in the data (`PartNo` for `partNo`): take that one away. */
  readonly instead?: string;
}

/** The name of a field as the server writes it. */
export const wireOf = (f: IrRecordField, jsonCase: string | null | undefined): string => (f.wire !== f.name ? f.wire : applyJsonCase(f.name, jsonCase));

const MOST = 40;
const plainName = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

const lastOf = <T>(at: readonly (string | number)[], kind: "string" | "number"): T | undefined => [...at].reverse().find((p) => typeof p === kind) as T | undefined;

/** `“qty” in row 3`, or `The data` for the whole. */
function placeWords(at: Misfit["at"]): string {
  const name = lastOf<string>(at, "string");
  const row = lastOf<number>(at, "number");
  if (name === undefined) return row === undefined ? tr("The data") : tr("Row {1}", Number(row) + 1);
  return row === undefined ? `“${name}”` : tr("“{1}” in row {2}", name, Number(row) + 1);
}

/** What a value of this type looks like: "a whole number". `null` when anything will do. */
export function typeWords(ty: IrTy, ir: IrApp): string | null {
  switch (ty.k) {
    case "bool":
      return tr("yes or no (true or false)");
    case "int":
      return tr("a whole number");
    case "float":
      return tr("a number");
    case "string":
    case "bytes":
    case "builtin_enum":
      return tr("a text");
    case "timestamp":
      return tr("a date and time such as 2026-12-01T08:15:00Z");
    case "duration":
      return tr("a number of milliseconds");
    case "file":
      return tr("a file");
    case "list":
      return tr("a list");
    case "map":
    case "record":
      return tr("a record with fields");
    case "enum":
      return tr("one of {1}", (ir.enums[ty.id]?.variants ?? []).map((v) => v.wire).join(", "));
    case "opt":
      return typeWords(ty.of, ir);
    case "type_ref":
      return ir.types[ty.id] ? typeWords(ir.types[ty.id]!.ty, ir) : null;
    default:
      return null;
  }
}

/** The value as the kind the app reads, when its text says the same; `undefined` if it does not. */
function converted(raw: unknown, ty: IrTy, ir: IrApp): unknown {
  if (raw === null || typeof raw === "object") return undefined;
  const text = String(raw).trim();
  if (ty.k === "string") return String(raw);
  if (ty.k === "bool") return /^(true|yes|1)$/i.test(text) ? true : /^(false|no|0)$/i.test(text) ? false : undefined;
  if (ty.k === "int" || ty.k === "float" || ty.k === "duration") {
    const n = text === "" ? Number.NaN : Number(text);
    return Number.isNaN(n) ? undefined : ty.k === "int" ? Math.round(n) : n;
  }
  if (ty.k === "enum") return ir.enums[ty.id]?.variants.find((v) => plainName(v.wire) === plainName(text) || plainName(v.name) === plainName(text))?.wire;
  return undefined;
}

/** Everything in `raw` that does not fit `ty`, at most forty places. */
export function misfits(raw: unknown, ty: IrTy, ir: IrApp, jsonCase: string | null | undefined): readonly Misfit[] {
  const out: Misfit[] = [];
  const fits = (v: unknown, t: IrTy): boolean => decodeWireValue(v, t, ir, jsonCase).ok;
  const sample = (t: IrTy, at: Misfit["at"]): unknown => {
    const name = lastOf<string>(at, "string");
    const row = lastOf<number>(at, "number");
    return sampleWireValue(t, ir, jsonCase, name ?? "text", Number(row ?? 0) + 1);
  };
  const no = (v: unknown, t: IrTy, at: Misfit["at"]): void => {
    const near = converted(v, t, ir);
    const better = near !== undefined && fits(near, t) ? near : sample(t, at);
    const place = placeWords(at);
    const should = typeWords(t, ir) ?? tr("something else");
    const text = v === null || v === undefined ? tr("{1} is empty, but should be {2}.", place, should) : tr("{1} should be {2}.", place, should);
    out.push({ at, text, missing: false, better });
  };
  const look = (v: unknown, t: IrTy, at: Misfit["at"]): void => {
    if (out.length >= MOST) return;
    switch (t.k) {
      case "opt":
        if (v !== null && v !== undefined) look(v, t.of, at);
        return;
      case "type_ref":
        if (ir.types[t.id]) look(v, ir.types[t.id]!.ty, at);
        return;
      case "list":
        if (Array.isArray(v)) v.forEach((x, i) => look(x, t.of, [...at, i]));
        else no(v, t, at);
        return;
      case "map":
        if (typeof v !== "object" || v === null || Array.isArray(v)) no(v, t, at);
        else for (const [k, x] of Object.entries(v)) look(x, t.value, [...at, k]);
        return;
      case "record": {
        if (typeof v !== "object" || v === null || Array.isArray(v)) return no(v, t, at);
        const obj = v as Readonly<Record<string, unknown>>;
        const known = new Set(t.fields.flatMap((f) => [f.name, wireOf(f, jsonCase)]));
        for (const f of t.fields) {
          const wire = wireOf(f, jsonCase);
          const here = Object.hasOwn(obj, wire) ? wire : f.name;
          const there = Object.hasOwn(obj, here) && obj[here] !== undefined;
          if (there) look(obj[here], f.ty, [...at, here]);
          else if (f.ty.k !== "opt") {
            const to = [...at, wire];
            const other = Object.keys(obj).find((k) => !known.has(k) && plainName(k) === plainName(wire));
            const text = other ? tr("{1} is missing. The data calls it “{2}”.", placeWords(to), other) : tr("{1} is missing.", placeWords(to));
            out.push({ at: to, text, missing: true, better: other && fits(obj[other], f.ty) ? obj[other] : sample(f.ty, to), ...(other ? { instead: other } : {}) });
          }
        }
        return;
      }
      default:
        if (!fits(v, t)) no(v, t, at);
    }
  };
  look(raw, ty, []);
  return out;
}

/** `root` with `value` at a place. */
export function putAt(root: unknown, at: Misfit["at"], value: unknown, without?: string): unknown {
  const [first, ...rest] = at;
  if (first === undefined) return value;
  if (Array.isArray(root)) return root.map((x, i) => (i === first ? putAt(x, rest, value, without) : x));
  const obj = root as Readonly<Record<string, unknown>>;
  const next = { ...obj, [first]: putAt(obj[first], rest, value, without) };
  return rest.length === 0 && without !== undefined ? Object.fromEntries(Object.entries(next).filter(([k]) => k !== without)) : next;
}

/** The data with every misfit made to fit; what fits already stays as it is. */
export function mended(raw: unknown, ty: IrTy, ir: IrApp, jsonCase: string | null | undefined): unknown {
  let now = raw;
  for (let round = 0; round < 500; round++) {
    const bad = misfits(now, ty, ir, jsonCase);
    if (bad.length === 0) break;
    for (const m of bad) now = putAt(now, m.at, m.better, m.instead);
  }
  return now;
}
