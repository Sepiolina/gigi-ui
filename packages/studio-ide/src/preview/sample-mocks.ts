import type { IrApi, IrApp, IrBehavior, IrEndpoint, IrTy } from "@gembarq/ir-types";
import { emptyScenarioFile, sampleFolder, type MockResponseRule, type MockScenarioFile } from "@gembarq/mock-sim";
import { recordRowType, sampleWireValue, spreadsheetTime } from "@gembarq/runtime-core";

/** A rule for `ep` with an answer made from its declared type (A-48). */
function sampleRule(ir: IrApp, api: IrApi, ep: IrEndpoint): MockResponseRule {
  const body = sampleWireValue(ep.response, ir, api.json_case, ep.name);
  // A stream sends one message and stays open for the simulator's own.
  if (ep.method === "SSE") return { events: [{ delay_ms: 500, data: body }], keep_open: true };
  return { status: 200, body };
}

/** Rows in a made-up CSV file. */
const CSV_ROWS = 5;

/**
 * Text for a made-up file (A-60). A CSV file gets the columns that the app's `CsvReader` asks for,
 * so reading it works before anyone wrote example files.
 */
export function sampleFile(ir: IrApp, name: string): string {
  const behaviors = [...ir.app_scope.behaviors, ...ir.stations.flatMap((s) => s.behaviors)];
  if (/\.(csv|tsv)$/i.test(name)) {
    const ty = behaviors.filter((b) => b.kind === "CsvReader").map((b) => recordRowType(rowsType(ir, b), ir)).find((t) => t != null);
    const fields = ty?.k === "record" ? ty.fields : [];
    if (fields.length > 0) {
      const cell = (v: unknown): string => {
        const text = v === null || v === undefined ? "" : typeof v === "object" ? "" : String(v);
        return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
      };
      const rows = Array.from({ length: CSV_ROWS }, (_, i) => fields.map((f) => {
        const v = sampleWireValue(f.ty, ir, null, f.name, i + 1);
        return cell(typeof v === "string" && /^\d{4}-\d\d-\d\dT/.test(v) ? spreadsheetTime(v) : v);
      }).join(","));
      return `${[fields.map((f) => cell(f.wire)).join(","), ...rows].join("\n")}\n`;
    }
    return "Step,Value,Result\nVoltage,12.1,Pass\nCurrent,0.52,Pass\n";
  }
  return `2026-12-01 08:15:00 Test started (${name})\n2026-12-01 08:15:02 Voltage 12.1 V\n2026-12-01 08:15:04 ERROR contact lost\n2026-12-01 08:15:09 Test finished\n`;
}

/** Declared type of the state field a `CsvReader` fills. */
function rowsType(ir: IrApp, b: IrBehavior): IrTy | null {
  const place = b.binds?.["rows"];
  if (!place) return null;
  if (place.scope === "global") return ir.globals[place.slot]?.ty ?? null;
  return ir.stations.find((s) => s.behaviors.includes(b))?.locals[place.slot]?.ty ?? null;
}

/** The starting `<app>.mocks.json` of an app: an answer that fits for every endpoint. */
export function starterScenarios(ir: IrApp): MockScenarioFile {
  const file = emptyScenarioFile(Object.fromEntries(ir.apis.flatMap((a) => a.endpoints.map((e) => [`${a.name}.${e.name}`, sampleRule(ir, a, e)]))));
  const folders = [...ir.app_scope.behaviors, ...ir.stations.flatMap((s) => s.behaviors)].filter((b) => b.kind === "Folder").flatMap((b) => {
    const text = (p: string): string => { const e = b.props[p]; return e?.op === "string" ? e.value : ""; };
    return text("folder") ? [[text("folder"), sampleFolder(text("pattern"), (n) => sampleFile(ir, n))] as const] : [];
  });
  return folders.length > 0 ? { ...file, folders: Object.fromEntries(folders) } : file;
}

/** The answer to a call that no scenario mentions yet; streams wait for the simulator instead. */
export function sampleAnswer(ir: IrApp, api: string, endpoint: string): MockResponseRule | undefined {
  const a = ir.apis.find((x) => x.name === api);
  const e = a?.endpoints.find((x) => x.name === endpoint);
  return a && e && e.method !== "SSE" ? sampleRule(ir, a, e) : undefined;
}
