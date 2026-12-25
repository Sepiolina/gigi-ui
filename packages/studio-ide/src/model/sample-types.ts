/**
 * Reads a sample JSON answer and writes the types it needs (A-49), so an author pastes what the
 * server sends and never writes a `type` line. Pure: the connection form shows the result, the
 * edit engine writes it.
 */
import { tr } from "../i18n/index.js";
import type { ViewModel } from "@gembarq/ir-types/edit";
import { applyJsonCase } from "@gembarq/runtime-core";
import { recordFieldsOf, type RecordField } from "./complete.js";

/** How a server spells names, as `json_case` has it; `null` = as written in the app. */
export type JsonCase = "camel" | "pascal" | "kebab" | null;

export type ParsedSample = { readonly ok: true; readonly value: unknown } | { readonly ok: false; readonly message: string };

/** Parses pasted JSON; the message says where it stops being JSON. */
export function parseSample(text: string): ParsedSample {
  if (!text.trim()) return { ok: false, message: tr("Paste what the server answers.") };
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (e) {
    const at = errorOffset(text, e);
    if (/[“”]/.test(text)) return { ok: false, message: tr("This has curly quotes (“ ”). JSON needs straight ones (\").") };
    return { ok: false, message: at === null ? tr("This is not complete JSON. Check the brackets and quotes at the end.") : tr("This is not JSON: check line {1}.", text.slice(0, at).split("\n").length) };
  }
}

function errorOffset(text: string, e: unknown): number | null {
  const msg = e instanceof Error ? e.message : "";
  const m = /position (\d+)/.exec(msg);
  const at = m ? Number(m[1]) : null;
  return at === null || at >= text.trimEnd().length ? null : at;
}

/** What one place of the sample holds. `unknown` is a `null` or the inside of an empty list. */
export type Shape =
  | { readonly k: "unknown" | "bool" | "int" | "float" | "text" | "time" | "any" }
  | { readonly k: "list"; readonly of: Shape; readonly none?: boolean }
  /** `name` = what the server's description calls it (A-52). */
  | { readonly k: "record"; readonly fields: ReadonlyMap<string, Shape>; readonly none?: boolean; readonly name?: string }
  | { readonly k: "map"; readonly of: Shape }
  | { readonly k: "opt"; readonly of: Shape };

const TIME = /^\d{4}-\d\d-\d\dT\d\d:\d\d(:\d\d(\.\d+)?)?(Z|[+-]\d\d:\d\d)$/;

/** The shape of a sample. */
export function shapeOf(v: unknown): Shape {
  if (v === null || v === undefined) return { k: "opt", of: { k: "unknown" } };
  if (typeof v === "boolean") return { k: "bool" };
  if (typeof v === "number") return { k: Number.isSafeInteger(v) ? "int" : "float" };
  if (typeof v === "string") return { k: TIME.test(v) ? "time" : "text" };
  if (Array.isArray(v)) return { k: "list", of: v.map(shapeOf).reduce(merge, { k: "unknown" }) };
  const fields = new Map(Object.entries(v as object).map(([k, x]) => [k, shapeOf(x)] as const));
  return fields.size ? { k: "record", fields } : { k: "any" };
}

const opt = (s: Shape): Shape => (s.k === "opt" || s.k === "any" ? s : { k: "opt", of: s });

/** One shape that fits both: list items may leave fields out or mix whole numbers and decimals. */
function merge(a: Shape, b: Shape): Shape {
  if (a.k === "unknown") return b;
  if (b.k === "unknown") return a;
  if (a.k === "opt" || b.k === "opt") return opt(merge(a.k === "opt" ? a.of : a, b.k === "opt" ? b.of : b));
  if (a.k === "record" && b.k === "record") {
    const fields = new Map<string, Shape>();
    for (const k of new Set([...a.fields.keys(), ...b.fields.keys()])) {
      const x = a.fields.get(k);
      const y = b.fields.get(k);
      fields.set(k, x && y ? merge(x, y) : opt((x ?? y)!));
    }
    return { k: "record", fields };
  }
  if (a.k === "list" && b.k === "list") return { k: "list", of: merge(a.of, b.of) };
  if (a.k === b.k) return a;
  const both = new Set([a.k, b.k]);
  if (both.has("int") && both.has("float")) return { k: "float" };
  if (both.has("text") && both.has("time")) return { k: "text" };
  return { k: "any" };
}

/** `serialNo`, `SerialNo`, `serial-no` → `serial_no`. */
export function snakeName(key: string): string {
  const s = key
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .replace(/[^A-Za-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .toLowerCase();
  return !s ? "field" : /^\d/.test(s) ? `n_${s}` : s;
}

/** `work_items` → `WorkItems`. */
export function pascalName(name: string): string {
  return snakeName(name).split("_").map((p) => p[0]!.toUpperCase() + p.slice(1)).join("");
}

/** `parts` → `part`, `entries` → `entry`: names one item of a list. */
export function singular(name: string): string {
  if (/(ss|us|is|news|series|status)$/i.test(name)) return name;
  if (/ies$/i.test(name) && name.length > 4) return `${name.slice(0, -3)}y`;
  if (/(ch|sh|x|ss|z)es$/i.test(name)) return name.slice(0, -2);
  return /s$/i.test(name) && name.length > 2 ? name.slice(0, -1) : name;
}

function keysOf(s: Shape): string[] {
  if (s.k === "opt" || s.k === "list" || s.k === "map") return keysOf(s.of);
  return s.k === "record" ? [...s.fields].flatMap(([k, x]) => [k, ...keysOf(x)]) : [];
}

/** The spelling most names of the samples follow. */
export function detectCase(samples: readonly unknown[]): JsonCase {
  return caseOf(samples.map(shapeOf));
}

/** {@link detectCase} for shapes. */
export function caseOf(shapes: readonly Shape[]): JsonCase {
  const keys = shapes.flatMap(keysOf);
  const misses = (c: JsonCase): number => keys.filter((k) => applyJsonCase(snakeName(k), c) !== k).length;
  let best: JsonCase = null;
  for (const c of ["camel", "pascal", "kebab"] as const) if (misses(c) < misses(best)) best = c;
  return best;
}

const BUILTIN = ["Bool", "Int", "Float", "String", "Duration", "Timestamp", "Bytes", "Unit", "File", "Json", "List", "Map", "Result", "HttpError", "FileError", "SaveOutcome", "Key", "Cue", "Tone", "Variant", "Size"];

/** Type names the app cannot use for something new. */
export function takenNames(view: ViewModel): Set<string> {
  return new Set([...BUILTIN, ...[...view.types, ...view.enums, ...view.apis, ...view.stations].map((x) => x.name)]);
}

export interface SampleTypes {
  /** Type of the whole sample (`List<WorkItem>`). */
  readonly typeSrc: string;
  /** New `type` declarations, the ones used by others first. */
  readonly decls: readonly string[];
  /** What Studio had to guess, in plain words. */
  readonly notes: readonly string[];
  /** The type with its fields in plain words, for the form's preview. */
  readonly fields: readonly RecordField[];
}

const sameFields = (a: readonly RecordField[], b: readonly RecordField[]): boolean =>
  a.length === b.length && a.every((x) => b.some((y) => x.name === y.name && x.ty.replace(/\s+/g, "") === y.ty.replace(/\s+/g, "") && x.wire === y.wire));

/**
 * The types for a sample. `name` names the outermost one, `taken` grows with every name used, and
 * `known` holds types that fit as they are (the app's own, and ones made for an earlier sample).
 * `sent` = the app sends it, so every name must be written exactly as the sample has it.
 */
export function typesFor(value: unknown, name: string, jsonCase: JsonCase, taken: Set<string>, known: Map<string, readonly RecordField[]>, sent = false): SampleTypes {
  return typesOf(shapeOf(value), name, jsonCase, taken, known, sent);
}

/** {@link typesFor} for a shape. */
export function typesOf(shape: Shape, name: string, jsonCase: JsonCase, taken: Set<string>, known: Map<string, readonly RecordField[]>, sent = false): SampleTypes {
  const whole = sent ? tr("The request") : tr("The answer");
  const decls: string[] = [];
  const notes: string[] = [];
  const note = (n: string): void => {
    if (!notes.includes(n)) notes.push(n);
  };

  const declare = (want: string, parent: string, fields: readonly RecordField[]): string => {
    for (const [n, f] of known) if (sameFields(f, fields)) return n;
    let n = taken.has(want) ? parent + want : want;
    for (let i = 2; taken.has(n); i++) n = `${want}${i}`;
    taken.add(n);
    known.set(n, fields);
    decls.push(`type ${n} = { ${fields.map((f) => `${f.name}${f.wire === undefined ? "" : ` as ${wireText(f.wire)}`}: ${f.ty}`).join(", ")} }`);
    return n;
  };

  const write = (s: Shape, called: string, at: string, parent = ""): string => {
    switch (s.k) {
      case "bool": return "Bool";
      case "int": return "Int";
      case "float": return "Float";
      case "text": return "String";
      case "time": return "Timestamp";
      case "unknown":
        note(tr("{1} is empty in the sample, so Studio guesses it is text.", at));
        return "String";
      case "any":
        note(tr("{1} holds different kinds of values, so it stays as raw JSON.", at));
        return "Json";
      case "opt": {
        const inner = write(s.of, called, at, parent);
        return inner === "Json" ? inner : `${inner}?`;
      }
      case "list":
        return `List<${write(s.of, singular(called), tr("An item of {1}", at === whole ? whole.toLowerCase() : at), parent)}>`;
      case "map":
        return `Map<String, ${write(s.of, singular(called), tr("An entry of {1}", at === whole ? whole.toLowerCase() : at), parent)}>`;
      case "record": {
        if (s.name) called = s.name;
        const used = new Set<string>();
        const fields = [...s.fields].map(([key, x]): RecordField => {
          const base = snakeName(key);
          let n = base;
          for (let i = 2; used.has(n); i++) n = `${base}_${i}`;
          used.add(n);
          const ty = write(x, pascalName(key), `“${key}”`, called);
          if (applyJsonCase(n, jsonCase) === key) return { name: n, ty };
          if (n !== key) return { name: n, ty, wire: key };
          // `serial_no as "serial_no"` still counts as spelled the server's usual way. Reading
          // accepts the plain name too; sending needs a name that differs.
          return sent ? { name: `${n}_value`, ty, wire: key } : { name: n, ty };
        });
        return declare(called, parent, fields);
      }
    }
  };

  const typeSrc = write(shape, name, whole);
  const top = /^(?:List<)?(\w+)/.exec(typeSrc)?.[1] ?? "";
  return { typeSrc, decls, notes, fields: known.get(top) ?? [] };
}

/** A key as the text after `as`. */
const wireText = (key: string): string =>
  `"${key
    .replace(/[\\"]/g, "\\$&")
    .replace(/[{}]/g, "$&$&")
    .replace(/[\p{Cc}\u2028\u2029]/gu, (c) => `\\u{${c.charCodeAt(0).toString(16)}}`)}"`;

/** The app's record types with their fields, to use again when a sample fits one. */
export function knownTypes(view: ViewModel): Map<string, readonly RecordField[]> {
  return new Map(view.types.map((t) => [t.name, recordFieldsOf(t.src)] as const).filter(([, f]) => f.length > 0));
}
