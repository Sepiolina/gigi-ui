import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FakeHost } from "@gembarq/host-bridge";
import type { IrApp, IrPlace, IrWidget } from "@gembarq/ir-types";
import { describe, expect, it } from "vitest";
import {
  GembarqRuntime,
  VirtualClock,
  decodeSavedRow,
  recordRowType,
  recordsToCsv,
  spreadsheetTime,
  type RuntimeValue,
} from "./index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..", "..");

function loadGoldenIr(snapFile: string): IrApp {
  const raw = fs.readFileSync(path.join(repoRoot, "tests", "fixtures", "ir", snapFile), "utf8");
  return JSON.parse(raw.slice(raw.indexOf("\n{") + 1)) as IrApp;
}

function findWidget(ws: readonly IrWidget[], name: string): IrWidget | null {
  for (const w of ws) {
    if (w.name === name) return w;
    const found = findWidget(w.children, name);
    if (found) return found;
  }
  return null;
}

const SAVED = {
  Operator: "1042",
  Tool: "TW-07",
  Serial: "SN-0001",
  "Torque (Nm)": 5.1,
  Result: "Pass",
  "Checked at": "2026-12-01T08:15:00.000Z",
};

/** Boots `examples/torque_log.gembarq` on a FakeHost whose record file may already hold rows. */
async function boot(seed: readonly unknown[] = []) {
  const ir = loadGoldenIr("record_store.snap");
  const host = new FakeHost();
  host.records.seed("torque_checks", seed);
  const clock = new VirtualClock(Date.parse("2026-12-02T09:00:00Z"));
  const rt = new GembarqRuntime({ ir, host, clock });
  rt.start();
  await rt.settle();
  const station = ir.stations[0]!;
  const w = (name: string) => {
    const found = findWidget(station.layout, name);
    if (!found) throw new Error(`no widget ${name}`);
    return found;
  };
  const type = (name: string, value: RuntimeValue) =>
    rt.writeTwoWayBind(w(name).binds["bind"] as IrPlace, value);
  const local = (name: string) =>
    rt.readPlaceValue({
      scope: "local",
      slot: station.locals.findIndex((l) => l.name === name),
      fields: [],
    });
  const click = async (name: string) => {
    rt.emitWidgetEvent(w(name).id, "click");
    clock.advanceBy(1);
    await rt.settle();
    // Host calls resolve on later microtasks.
    for (let i = 0; i < 5; i++) await rt.settle();
  };
  const count = () => {
    const b = station.behaviors.find((x) => x.kind === "RecordStore")!;
    return rt.evalPureExpr({ op: "behavior_expr", scope: "station", behavior: b.id, prop: "count" });
  };
  return { ir, rt, host, type, local, click, count };
}

describe("RecordStore (A-44)", () => {
  it("fills the bound list with the saved rows, newest first", async () => {
    const older = { ...SAVED, Serial: "SN-0000", "Checked at": "2026-11-30T10:00:00.000Z" };
    const { local, count } = await boot([older, SAVED]);
    const rows = local("records") as Record<string, RuntimeValue>[];
    expect(rows.map((r) => r["serial"])).toEqual(["SN-0001", "SN-0000"]);
    expect(rows[0]!["torque"]).toBe(5.1);
    expect(count()).toBe(2);
  });

  it("saves a check to the file and puts it at the top of the list", async () => {
    const { host, type, local, click, count } = await boot([SAVED]);
    type("operator_in", "1042");
    type("tool_in", "TW-07");
    await click("setup");
    type("serial_in", "SN-0002");
    type("torque_in", 5.9);
    await click("save");

    const saved = host.records.rows("torque_checks");
    expect(saved).toHaveLength(2);
    // Saved under the column names, in the record's field order.
    expect(Object.keys(saved[1] as object)).toEqual([
      "Operator",
      "Tool",
      "Serial",
      "Torque (Nm)",
      "Result",
      "Checked at",
    ]);
    expect(saved[1]).toMatchObject({ Serial: "SN-0002", "Torque (Nm)": 5.9, Result: "Fail" });
    const rows = local("records") as Record<string, RuntimeValue>[];
    expect(rows.map((r) => r["serial"])).toEqual(["SN-0002", "SN-0001"]);
    expect(local("serial")).toBe("");
    expect(count()).toBe(2);
  });

  it("keeps at most `show` rows in the list while the file keeps all of them", async () => {
    const many = Array.from({ length: 60 }, (_, i) => ({ ...SAVED, Serial: `SN-${i}` }));
    const { local, count } = await boot(many);
    const rows = local("records") as Record<string, RuntimeValue>[];
    expect(rows).toHaveLength(50);
    expect(rows[0]!["serial"]).toBe("SN-59");
    expect(count()).toBe(60);
  });

  it("exports every saved row as CSV through the Save dialog", async () => {
    const { host, click } = await boot([SAVED, { ...SAVED, Serial: "=cmd()", Result: "Fail" }]);
    host.queueDialogSaveAs({ tag: "Saved", name: "torque_checks.csv" });
    await click("export");

    const create = host.logEntries.find((e) => e.op === "file_create_text");
    expect(create).toBeDefined();
    const text = create!.op === "file_create_text" ? create!.spec.text : "";
    const lines = text.replace(/^\ufeff/, "").trimEnd().split("\r\n");
    expect(lines[0]).toBe("Operator,Tool,Serial,Torque (Nm),Result,Checked at");
    expect(lines[1]).toBe(
      `1042,TW-07,SN-0001,5.1,Pass,${spreadsheetTime("2026-12-01T08:15:00.000Z")}`,
    );
    // A value that looks like a formula stays text.
    expect(lines[2]).toContain(",'=cmd(),");
    const save = host.logEntries.find((e) => e.op === "dialog_save_as");
    expect(save?.op === "dialog_save_as" && save.spec.suggestedName).toBe("torque_checks.csv");
  });

  it("returns a FileError when the station cannot save, and shows it to the operator", async () => {
    const { rt, host, type, click } = await boot();
    type("operator_in", "1042");
    type("tool_in", "TW-07");
    await click("setup");
    type("serial_in", "SN-0003");
    host.records.failure = "disk full";
    await click("save");
    expect(rt.toasts.some((t) => t.text.includes("The check was not saved: disk full"))).toBe(true);
  });

  it("still shows rows saved before a field was added", async () => {
    const { ir } = await boot();
    const listTy = ir.stations[0]!.locals.find((l) => l.name === "records")!.ty;
    const rowTy = recordRowType(listTy, ir)!;
    const old: Record<string, unknown> = { ...SAVED };
    delete old["Tool"];
    const row = decodeSavedRow(old, rowTy, ir) as Record<string, RuntimeValue>;
    expect(row["tool"]).toBe("");
    expect(row["serial"]).toBe("SN-0001");
    expect(decodeSavedRow("not a row", rowTy, ir)).toBeNull();
    expect(recordsToCsv([], rowTy, ir)).toBe(
      "\ufeffOperator,Tool,Serial,Torque (Nm),Result,Checked at\r\n",
    );
  });
});
