/**
 * Made-up server answers that fit a declared type (A-48), so a new app's calls succeed in Studio's
 * Preview before anyone has written mock answers.
 */

import type { IrApp, IrTy } from "@gembarq/ir-types";
import { applyJsonCase } from "./value.js";

/** Rows in a made-up list. */
const LIST_ROWS = 2;
/** Records nested deeper than this end in an empty list, `null` or `{}` (types may refer to themselves). */
const MAX_DEPTH = 5;

const BUILTIN_SAMPLE: Readonly<Record<string, string>> = { Tone: "Info", Variant: "Primary", Size: "Medium", Cue: "Info", Key: "Enter" };

/**
 * JSON that `decodeWireValue` accepts for `ty`: wire names, `json_case` and enum values as the
 * server would send them. Texts are named after their field (`"serial 1"`), and list rows count up.
 */
export function sampleWireValue(ty: IrTy, ir: IrApp, jsonCase: string | null | undefined, name = "text", row = 1, depth = 0): unknown {
  const next = (t: IrTy, n: string, r: number): unknown => sampleWireValue(t, ir, jsonCase, n, r, depth + 1);
  switch (ty.k) {
    case "unit":
    case "result":
      return null;
    case "bool":
      return true;
    case "int":
      return row;
    case "float":
      return row + 0.5;
    case "string":
      return `${name.replace(/_/g, " ")} ${row}`;
    case "duration":
      return 1000 * row;
    case "timestamp":
      return `2026-01-01T08:${String(row % 60).padStart(2, "0")}:00Z`;
    case "bytes":
      return "";
    case "file":
      return { id: `sample-${name}-${row}`, name: `${name}.txt`, size: 0 };
    case "json":
      return {};
    case "opt":
      return depth >= MAX_DEPTH ? null : next(ty.of, name, row);
    case "list":
      return depth >= MAX_DEPTH ? [] : Array.from({ length: LIST_ROWS }, (_, i) => next(ty.of, name, i + 1));
    case "map":
      return depth >= MAX_DEPTH ? {} : { [`${name} 1`]: next(ty.value, name, 1) };
    case "enum":
      return ir.enums[ty.id]?.variants[0]?.wire ?? "";
    case "builtin_enum":
      return BUILTIN_SAMPLE[ty.name] ?? "";
    case "type_ref": {
      const decl = ir.types[ty.id];
      return decl ? sampleWireValue(decl.ty, ir, jsonCase, name, row, depth) : null;
    }
    case "record": {
      const out: Record<string, unknown> = {};
      for (const f of ty.fields) {
        out[f.wire !== f.name ? f.wire : applyJsonCase(f.name, jsonCase)] = next(f.ty, f.name, row);
      }
      return out;
    }
  }
}
