import type { BehaviorContext, BehaviorDefinition } from "../behavior.js";
import { readCsv } from "../csv.js";
import { formatValue, isFileValue, makeOk, type RuntimeValue } from "../value.js";
import { MAX_TEXT_BYTES, fileError } from "./folder.js";
import { recordRowType } from "./record-store.js";

const DEFAULT_SHOW = 5_000;
const MAX_SHOW = 100_000;

/** Built-in `CsvReader@1` behavior (A-60): fills a list of records from a CSV file. */
export const csvReaderBehavior: BehaviorDefinition = {
  kind: "CsvReader",
  version: 1,
  triggers: [],
  actions: ["read", "clear"],
  expressions: ["count"],
  create(ctx: BehaviorContext) {
    const separator = formatValue(ctx.props["separator"] ?? "auto");
    const show = ctx.props["show"];
    const limit = typeof show === "number" ? Math.min(MAX_SHOW, Math.max(1, Math.floor(show))) : DEFAULT_SHOW;
    const rowTy = recordRowType(ctx.bindType("rows"), ctx.ir);
    /** Counts reads, so a slow one cannot replace the rows of a later one. */
    let turn = 0;
    let count = 0;

    return {
      readExpr(prop) {
        return prop === "count" ? count : null;
      },
      async callAction(action, args): Promise<RuntimeValue> {
        if (ctx.signal.aborted) return null;
        const mine = ++turn;
        if (action === "clear") {
          count = 0;
          ctx.writeBind("rows", []);
          return null;
        }
        const file = args[0] ?? null;
        if (action !== "read") return null;
        if (!isFileValue(file)) return fileError("there is no file to read");
        if (!rowTy) return fileError("'rows' is not a list of records");
        try {
          const text = await ctx.host.fileReadText(file.handle.id, MAX_TEXT_BYTES, ctx.signal);
          if (ctx.signal.aborted) return null;
          const result = readCsv(text, rowTy, ctx.ir, separator, limit);
          if (!result.ok) return fileError(`${file.handle.name}: ${result.message}`);
          if (mine === turn) {
            count = result.rows.length;
            ctx.writeBind("rows", result.rows);
          }
          return makeOk(result.rows.length);
        } catch (err) {
          return fileError(err);
        }
      },
    };
  },
};
