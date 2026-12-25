/** Made-up rows as a table to type in and to paste into (A-72, A-73). */
import { csvLines } from "@gembarq/runtime-core";
import { cellValue, columnsOf, type Row } from "./made-up-server.js";
import type { ColumnType } from "./server-data.js";

/** The columns of a table: what the rows have, then what the app expects besides. */
export function tableColumns(rows: readonly Row[], types: readonly ColumnType[] | null): readonly string[] {
  const known = (types ?? []).map((t) => t.name);
  return [...known, ...columnsOf(rows).filter((c) => !known.includes(c))];
}

const plain = (s: string): string => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, "");

/** The value for a typed text, of the kind the app expects in that column. */
export function typedCell(text: string, type: ColumnType | undefined, was: unknown, column: readonly unknown[]): unknown {
  if (!type) return cellValue(text, was, column);
  const t = text.trim();
  const k = type.base.k;
  if (t === "") return type.optional || k !== "string" ? null : "";
  if (k === "int" || k === "float" || k === "duration") {
    // `1,250` as spreadsheets copy it.
    const n = Number(/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(t) ? t.replaceAll(",", "") : t);
    return Number.isFinite(n) ? n : text;
  }
  if (k === "bool") return /^(true|yes|1)$/i.test(t) ? true : /^(false|no|0)$/i.test(t) ? false : text;
  if (k === "enum") return type.choices?.find((c) => plain(c) === plain(t)) ?? text;
  if (k === "string" || k === "timestamp" || k === "bytes") return text;
  try {
    return JSON.parse(t) as unknown;
  } catch {
    return text;
  }
}

/** Cells of a text as spreadsheets copy it: tabs and lines, with quotes around cells that have either. */
const cellsOf = (text: string, between = "\t"): readonly (readonly string[])[] => [...csvLines(text, between)].map((l) => l.cells);

/** Columns that a first line names, or `null` when it is a row like the others. */
function headerOf(cells: readonly string[], columns: readonly string[]): readonly (string | null)[] | null {
  const found = cells.map((c) => columns.find((n) => plain(n) !== "" && plain(n) === plain(c)) ?? null);
  return found.filter((f) => f !== null).length * 2 >= cells.length ? found : null;
}

/** What is pasted fills more than the cell it is pasted into. */
export const isTable = (text: string): boolean => /\t|\r?\n[^\r\n]/.test(text);

/**
 * Rows with a copied piece of a spreadsheet in them, from the cell `at` on. A first line with the
 * names of the columns puts each value where it belongs. Rows that are missing are made by `fresh`.
 */
export function pastedRows(rows: readonly Row[], types: readonly ColumnType[] | null, at: { readonly row: number; readonly column: number }, text: string, fresh: (rows: readonly Row[]) => Row): readonly Row[] {
  const columns = tableColumns(rows, types);
  let cells = cellsOf(text);
  let header = headerOf(cells[0]!, columns);
  if (!text.includes("\t")) {
    // The text of a CSV file, when its first line says so.
    for (const between of [",", ";"]) {
      const other = cellsOf(text, between);
      if (other[0]!.length > 1 && headerOf(other[0]!, columns)) {
        cells = other;
        header = headerOf(other[0]!, columns);
      }
    }
  }
  const lines = header ? cells.slice(1) : cells;
  const out = [...rows];
  lines.forEach((line, i) => {
    const n = at.row + i;
    while (out.length <= n) out.push(fresh(out));
    const next: Record<string, unknown> = { ...out[n] };
    line.forEach((cell, c) => {
      const name = header ? header[c] : columns[at.column + c];
      if (name != null) next[name] = typedCell(cell, types?.find((t) => t.name === name), rows[n]?.[name], rows.map((r) => r[name]));
    });
    out[n] = next;
  });
  return out;
}
