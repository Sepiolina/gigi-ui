import type { IrApp, IrRecordField, IrTy } from "@gembarq/ir-types";
import type { BehaviorContext, BehaviorDefinition } from "../behavior.js";
import {
  decodeWireValue,
  encodeWireValue,
  formatValue,
  isRecordValue,
  makeErr,
  makeOk,
  makeTagged,
  saveOutcomeToValue,
  type RuntimeValue,
} from "../value.js";

/** Most rows `show` may keep in the bound list. */
const MAX_SHOW = 10_000;
const DEFAULT_SHOW = 100;

/** Follows type aliases (and optionals, when `throughOpt`) to the type underneath. */
function resolveTy(ty: IrTy | null, ir: IrApp, throughOpt = false): IrTy | null {
  let cur = ty;
  for (let guard = 0; cur && guard < 64; guard++) {
    if (cur.k === "type_ref") cur = ir.types[cur.id]?.ty ?? null;
    else if (throughOpt && cur.k === "opt") cur = cur.of;
    else return cur;
  }
  return cur;
}

/** Record type of the rows of a `List<Record>` place type, or `null`. */
export function recordRowType(listTy: IrTy | null, ir: IrApp): IrTy | null {
  const list = resolveTy(listTy, ir);
  if (!list || list.k !== "list") return null;
  const elem = resolveTy(list.of, ir);
  return elem && elem.k === "record" ? elem : null;
}

/** A starting value of `ty`, used for fields an older version of the app did not save. */
function emptyWire(ty: IrTy, ir: IrApp): unknown {
  const t = resolveTy(ty, ir);
  if (!t) return null;
  switch (t.k) {
    case "string":
    case "bytes":
      return "";
    case "int":
    case "float":
    case "duration":
      return 0;
    case "bool":
      return false;
    case "timestamp":
      return new Date(0).toISOString();
    case "list":
      return [];
    case "map":
      return {};
    case "enum":
      return ir.enums[t.id]?.variants[0]?.wire ?? null;
    case "record": {
      const out: Record<string, unknown> = {};
      for (const f of t.fields) out[f.wire] = emptyWire(f.ty, ir);
      return out;
    }
    default:
      return null;
  }
}

/**
 * Decodes a saved row. Rows saved before a field was added get that field's starting value, so a
 * changed record type does not hide old records. Returns `null` for rows that still do not fit.
 */
export function decodeSavedRow(raw: unknown, rowTy: IrTy, ir: IrApp): RuntimeValue | null {
  const first = decodeWireValue(raw, rowTy, ir, null);
  if (first.ok) return first.value;
  const rec = resolveTy(rowTy, ir);
  if (!rec || rec.k !== "record" || typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return null;
  }
  const filled: Record<string, unknown> = { ...(raw as Record<string, unknown>) };
  for (const f of rec.fields) {
    if (!(f.wire in filled) && !(f.name in filled)) filled[f.wire] = emptyWire(f.ty, ir);
  }
  const second = decodeWireValue(filled, rowTy, ir, null);
  return second.ok ? second.value : null;
}

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** `2026-08-26 18:27:05` in the PC's own time zone, a form spreadsheets read as a date. */
export function spreadsheetTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return (
    `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ` +
    `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
  );
}

function csvCell(raw: unknown, ty: IrTy, ir: IrApp): string {
  const t = resolveTy(ty, ir, true);
  let text: string;
  if (raw === null || raw === undefined) text = "";
  else if (t?.k === "timestamp" && typeof raw === "string") text = spreadsheetTime(raw);
  else if (typeof raw === "string") {
    text = raw;
    // A scanned or typed value that starts like a formula must stay text in a spreadsheet.
    if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  } else if (typeof raw === "number" || typeof raw === "boolean") text = String(raw);
  else text = JSON.stringify(raw);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/**
 * CSV of saved rows (oldest first): a header with each field's wire name (`as "…"` sets it), one
 * line per row, UTF-8 with a byte-order mark and CRLF line ends so spreadsheet programs open it
 * with the right characters.
 */
export function recordsToCsv(rows: readonly unknown[], rowTy: IrTy, ir: IrApp): string {
  const rec = resolveTy(rowTy, ir);
  const fields: readonly IrRecordField[] = rec && rec.k === "record" ? rec.fields : [];
  const lines = [fields.map((f) => csvCell(f.wire, { k: "string" }, ir)).join(",")];
  for (const row of rows) {
    const obj =
      typeof row === "object" && row !== null && !Array.isArray(row)
        ? (row as Record<string, unknown>)
        : {};
    lines.push(
      fields.map((f) => csvCell(f.wire in obj ? obj[f.wire] : obj[f.name], f.ty, ir)).join(","),
    );
  }
  return `\ufeff${lines.join("\r\n")}\r\n`;
}

function fileError(err: unknown): RuntimeValue {
  const message = err instanceof Error ? err.message : String(err);
  return makeErr(makeTagged("Io", [message]));
}

function showLimit(raw: RuntimeValue | undefined): number {
  if (typeof raw !== "number" || !Number.isFinite(raw)) return DEFAULT_SHOW;
  return Math.min(MAX_SHOW, Math.max(0, Math.floor(raw)));
}

/**
 * Built-in `RecordStore@1` behavior (A-44): keeps records in a file on the client PC. When its
 * scope opens it reads the newest `show` rows into the bound `rows` list (newest first); `add`
 * saves a row and puts it at the top of the list; `find` looks through every saved row; `export`
 * writes them all to a CSV file through the Save-As dialog.
 */
export const recordStoreBehavior: BehaviorDefinition = {
  kind: "RecordStore",
  version: 1,
  triggers: [],
  actions: ["add", "export", "find"],
  expressions: ["count"],
  create(ctx: BehaviorContext) {
    const file = formatValue(ctx.props["file"] ?? "");
    const show = showLimit(ctx.props["show"]);
    const rowTy = recordRowType(ctx.bindType("rows"), ctx.ir);
    let count = 0;
    /** Every saved row, oldest first, once `find` has read them; `add` keeps it up to date. */
    let all: RuntimeValue[] | null = null;

    const decodeRows = (raws: readonly unknown[]): RuntimeValue[] => {
      if (!rowTy) return [];
      const out: RuntimeValue[] = [];
      for (const raw of raws) {
        const value = decodeSavedRow(raw, rowTy, ctx.ir);
        if (value !== null) out.push(value);
      }
      return out;
    };

    const ready = (async () => {
      try {
        const page = await ctx.host.recordsLoad(
          { scopeId: ctx.scopeId, epoch: ctx.epoch, file, limit: show },
          ctx.signal,
        );
        if (ctx.signal.aborted) return;
        count = page.count;
        const rows = decodeRows(page.rows);
        const unreadable = page.rows.length - rows.length;
        ctx.writeBind("rows", rows);
        if (unreadable > 0) {
          ctx.emitToast(
            "warn",
            `${unreadable} saved record(s) in "${file}" no longer fit the record type and are not shown`,
          );
        }
      } catch (err) {
        if (ctx.signal.aborted) return;
        const message = err instanceof Error ? err.message : String(err);
        ctx.emitToast("error", `Could not read the saved records "${file}": ${message}`);
      }
    })();

    return {
      readExpr(prop) {
        return prop === "count" ? count : null;
      },
      async callAction(action, args): Promise<RuntimeValue> {
        await ready;
        if (ctx.signal.aborted) return null;
        if (!rowTy) return fileError(new Error("'rows' is not a list of records"));

        if (action === "add") {
          const row = args[0] ?? null;
          try {
            const wire = encodeWireValue(row, rowTy, ctx.ir, null);
            const total = await ctx.host.recordsAppend(file, wire, ctx.signal);
            if (ctx.signal.aborted) return null;
            count = total;
            all?.push(row);
            const shown = ctx.readBind("rows");
            const list = Array.isArray(shown) ? shown : [];
            ctx.writeBind("rows", [row, ...list].slice(0, show));
            return makeOk(null);
          } catch (err) {
            return fileError(err);
          }
        }

        if (action === "find") {
          // The newest record whose field has this text, whether the list shows it or not.
          const [field, wanted] = [formatValue(args[0] ?? ""), formatValue(args[1] ?? "").trim()];
          try {
            all ??= decodeRows(await ctx.host.recordsReadAll(file, ctx.signal));
            if (ctx.signal.aborted) return null;
            return all.filter((r) => isRecordValue(r) && formatValue(r[field] ?? "") === wanted).at(-1) ?? null;
          } catch (err) {
            if (ctx.signal.aborted) return null;
            const message = err instanceof Error ? err.message : String(err);
            ctx.emitToast("error", `Could not read the saved records "${file}": ${message}`);
            return null;
          }
        }

        if (action === "export") {
          const name = formatValue(args[0] ?? `${file}.csv`) || `${file}.csv`;
          try {
            const raws = await ctx.host.recordsReadAll(file, ctx.signal);
            if (ctx.signal.aborted) return null;
            const text = recordsToCsv(raws, rowTy, ctx.ir);
            const handle = await ctx.host.fileCreateText(
              { scopeId: ctx.scopeId, epoch: ctx.epoch, name, text, mime: "text/csv" },
              ctx.signal,
            );
            if (ctx.signal.aborted) return null;
            const outcome = await ctx.host.dialogSaveAs(
              {
                scopeId: ctx.scopeId,
                epoch: ctx.epoch,
                fileId: handle.id,
                suggestedName: name,
                filters: [{ name: "CSV (opens in Excel)", extensions: ["csv"] }],
              },
              ctx.signal,
            );
            return makeOk(saveOutcomeToValue(outcome));
          } catch (err) {
            return fileError(err);
          }
        }

        return null;
      },
    };
  },
};
