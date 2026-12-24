/**
 * Reading CSV logs into records (A-60). Test equipment writes many kinds: `,`, `;` or tabs between
 * the columns, lines about the machine above the titles, `5,1` for 5.1, and more columns than an app needs.
 */

import type { IrApp, IrRecordField, IrTy } from "@gembarq/ir-types";
import type { RuntimeValue } from "./value.js";

/** Lines looked at to find the column titles. */
const TITLE_LINES = 100;
const SEPARATORS = [",", ";", "\t", "|"] as const;

/** One line of cells, with its line number in the file. */
interface CsvLine {
  readonly at: number;
  readonly cells: readonly string[];
}

/** Splits CSV text into lines of cells. A quoted cell may hold separators, line breaks and `""`. */
export function* csvLines(text: string, separator: string): Generator<CsvLine> {
  let cells: string[] = [];
  let cell = "";
  let line = 1;
  let at = 1;
  let i = text.charCodeAt(0) === 0xfeff ? 1 : 0;
  while (i < text.length) {
    const c = text[i]!;
    if (c === '"' && cell.trim() === "") {
      // Quoted: up to the next quote that is not doubled.
      cell = "";
      i++;
      while (i < text.length) {
        const end = text.indexOf('"', i);
        const part = end < 0 ? text.slice(i) : text.slice(i, end);
        for (const ch of part) if (ch === "\n") line++;
        cell += part;
        i = end < 0 ? text.length : end + 1;
        if (end < 0 || text[i] !== '"') break;
        cell += '"';
        i++;
      }
      // Anything up to the separator belongs to the cell as well (`"a"b`).
      while (i < text.length && text[i] !== separator && text[i] !== "\n" && text[i] !== "\r") cell += text[i++]!;
    } else if (c === separator) {
      cells.push(cell);
      cell = "";
      i++;
    } else if (c === "\n" || c === "\r") {
      i += c === "\r" && text[i + 1] === "\n" ? 2 : 1;
      cells.push(cell);
      yield { at, cells };
      cells = [];
      cell = "";
      at = ++line;
    } else {
      cell += c;
      i++;
    }
  }
  if (cell !== "" || cells.length > 0) {
    cells.push(cell);
    yield { at, cells };
  }
}

/** Follows named types to the type itself. */
function resolve(ty: IrTy, ir: IrApp): IrTy {
  let cur = ty;
  for (let guard = 0; cur.k === "type_ref" && guard < 64; guard++) {
    const next = ir.types[cur.id]?.ty;
    if (!next) break;
    cur = next;
  }
  return cur;
}

const plain = (s: string): string => s.trim().replace(/[\s_]+/g, " ").toLowerCase();

/** Column of each field, or `-1`. A column is found by its title in `as "…"` or the field's name. */
function columnsOf(cells: readonly string[], fields: readonly IrRecordField[]): number[] {
  const titles = cells.map(plain);
  return fields.map((f) => {
    const byTitle = titles.indexOf(plain(f.wire));
    return byTitle >= 0 ? byTitle : titles.indexOf(plain(f.name));
  });
}

/** Outcome of reading a CSV file. */
export type CsvResult = { readonly ok: true; readonly rows: RuntimeValue[] } | { readonly ok: false; readonly message: string };

/**
 * Reads the columns that `rowTy` names. The titles may stand below other lines. Columns the type
 * does not name are left out, and so are empty lines. `separator` is `"auto"`, one character or `"tab"`.
 */
export function readCsv(text: string, rowTy: IrTy, ir: IrApp, separator: string, limit: number): CsvResult {
  const rec = resolve(rowTy, ir);
  const fields = rec.k === "record" ? rec.fields : [];
  const needed = fields.map((f) => resolve(f.ty, ir).k !== "opt");
  const asked = separator === "tab" ? "\t" : separator;
  const tries = asked === "auto" || asked === "" ? SEPARATORS : [asked[0]!];

  let best: { readonly sep: string; readonly title: CsvLine; readonly columns: number[]; readonly found: number } | null = null;
  for (const sep of tries) {
    let seen = 0;
    for (const line of csvLines(text, sep)) {
      if (++seen > TITLE_LINES) break;
      const columns = columnsOf(line.cells, fields);
      const found = columns.filter((c) => c >= 0).length;
      if (found > (best?.found ?? 0)) best = { sep, title: line, columns, found };
    }
  }
  const missing = fields.filter((_, i) => needed[i] && (best?.columns[i] ?? -1) < 0).map((f) => `"${f.wire}"`);
  if (missing.length > 0 || !best) {
    const first = best?.title.cells.map((c) => c.trim()).filter((c) => c !== "").slice(0, 12).join(", ");
    const what = missing.length === 1 ? `there is no column titled ${missing[0]}` : `there are no columns titled ${missing.join(", ")}`;
    return { ok: false, message: best ? `${what}. The file has: ${first}` : what };
  }

  const rows: RuntimeValue[] = [];
  for (const line of csvLines(text, best.sep)) {
    if (rows.length >= limit) break;
    if (line.at <= best.title.at || line.cells.every((c) => c.trim() === "")) continue;
    const row: Record<string, RuntimeValue> = {};
    for (let i = 0; i < fields.length; i++) {
      const f = fields[i]!;
      const raw = (line.cells[best.columns[i]!] ?? "").trim();
      const v = cellValue(raw, f.ty, ir, best.sep);
      if (v === undefined) {
        return { ok: false, message: `line ${line.at}, column "${f.wire}": ${raw === "" ? "the cell is empty" : `"${raw}" is not ${wanted(f.ty, ir)}`}` };
      }
      row[f.name] = v;
    }
    rows.push(row);
  }
  return { ok: true, rows };
}

/** What a cell of this type should hold, for messages. */
function wanted(ty: IrTy, ir: IrApp): string {
  const t = resolve(ty, ir);
  switch (t.k) {
    case "opt":
      return wanted(t.of, ir);
    case "int":
      return "a whole number";
    case "float":
      return "a number";
    case "bool":
      return "yes or no";
    case "timestamp":
      return "a date and time such as 2026-12-01 08:15:00";
    case "enum":
      return `one of ${ir.enums[t.id]?.variants.map((v) => v.wire).join(", ") ?? ""}`;
    default:
      return "text";
  }
}

/** The value of a cell, or `undefined` when it does not fit the type. */
export function cellValue(raw: string, ty: IrTy, ir: IrApp, separator = ","): RuntimeValue | undefined {
  const t = resolve(ty, ir);
  switch (t.k) {
    case "opt":
      return raw === "" ? null : cellValue(raw, t.of, ir, separator);
    case "string":
      return raw;
    case "int":
    case "float": {
      const n = readNumber(raw, separator !== ",");
      return t.k === "int" && !Number.isSafeInteger(n) ? undefined : n;
    }
    case "bool": {
      const word = raw.toLowerCase();
      if (["true", "yes", "1"].includes(word)) return true;
      return ["false", "no", "0"].includes(word) ? false : undefined;
    }
    case "timestamp":
      return readTime(raw);
    case "enum": {
      const word = raw.toLowerCase();
      const variants = ir.enums[t.id]?.variants ?? [];
      const at = variants.findIndex((v) => v.wire.toLowerCase() === word || v.name.toLowerCase() === word);
      const v = variants[at];
      return v ? { $kind: "enum", enumId: t.id, variant: at, name: v.name, wire: v.wire } : undefined;
    }
    default:
      return undefined;
  }
}

/** The number a text holds. `comma`: `5,1` is 5.1, as much equipment writes it. */
export function readNumber(raw: string, comma: boolean): number | undefined {
  const text = comma && /^[+-]?\d+,\d+$/.test(raw) ? raw.replace(",", ".") : raw;
  if (!/^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/.test(text)) return undefined;
  const n = Number(text);
  return Number.isFinite(n) ? n : undefined;
}

/** The time a text holds. Year first, as most equipment writes it; without a zone it is the PC's own time. */
export function readTime(raw: string): string | undefined {
  const m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T ]+(\d{1,2}):(\d{2})(?::(\d{2})(?:[.,](\d{1,9}))?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(raw);
  if (!m) return undefined;
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4] ?? "0", m[5] ?? "0", m[6] ?? "0"].map(Number) as [number, number, number, number, number, number];
  const ms = Math.floor(Number(`0.${m[7] ?? "0"}`) * 1000);
  const date = new Date(y, mo - 1, d, h, mi, s, ms);
  // `2026-02-31` would quietly become the 3rd of March.
  if (mo < 1 || mo > 12 || h > 23 || mi > 59 || s > 59 || new Date(Date.UTC(y, mo - 1, d)).getUTCDate() !== d) return undefined;
  if (!m[8]) return date.toISOString();
  const zone = m[8].toUpperCase();
  const minutes = zone === "Z" ? 0 : (zone[0] === "-" ? -1 : 1) * (Number(zone.slice(1, 3)) * 60 + Number(zone.slice(-2)));
  return new Date(Date.UTC(y, mo - 1, d, h, mi, s, ms) - minutes * 60_000).toISOString();
}
