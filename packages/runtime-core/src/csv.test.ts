import type { IrApp, IrTy } from "@gembarq/ir-types";
import { describe, expect, it } from "vitest";
import { cellValue, csvLines, readCsv } from "./csv.js";

const ir = {
  types: [],
  enums: [{ id: 0, name: "Verdict", variants: [{ name: "Pass", wire: "PASS" }, { name: "Fail", wire: "FAIL" }] }],
} as unknown as IrApp;
const f = (name: string, wire: string, ty: IrTy) => ({ name, wire, ty });
const row: IrTy = {
  k: "record",
  fields: [
    f("step", "Step", { k: "string" }),
    f("value", "Value (V)", { k: "float" }),
    f("note", "Note", { k: "opt", of: { k: "string" } }),
    f("result", "Result", { k: "enum", id: 0 }),
  ],
} as unknown as IrTy;
const read = (text: string, separator = "auto", limit = 100) => readCsv(text, row, ir, separator, limit);

describe("csvLines (A-60)", () => {
  it("keeps separators, line breaks and quotes inside quotes", () => {
    const got = [...csvLines('\ufeffa,"b,""c""\r\nd",e\r\n\n1,2', ",")];
    expect(got).toEqual([
      { at: 1, cells: ["a", 'b,"c"\r\nd', "e"] },
      { at: 3, cells: [""] },
      { at: 4, cells: ["1", "2"] },
    ]);
  });

  it("copes with a quote that never closes and with no last line break", () => {
    expect([...csvLines('a,"b\nc', ",")]).toEqual([{ at: 1, cells: ["a", "b\nc"] }]);
    expect([...csvLines("", ",")]).toEqual([]);
  });
});

describe("readCsv (A-60)", () => {
  it("finds the titles below other lines, whatever the separator and the order", () => {
    const text = "Tester;TB-03\nOperator;1042\n\nresult;VALUE_(v);Extra;step\nPASS;5,1;x;Supply\n\nfail;0.3;;Idle\n";
    expect(read(text)).toEqual({
      ok: true,
      rows: [
        { step: "Supply", value: 5.1, note: null, result: { $kind: "enum", enumId: 0, variant: 0, name: "Pass", wire: "PASS" } },
        { step: "Idle", value: 0.3, note: null, result: { $kind: "enum", enumId: 0, variant: 1, name: "Fail", wire: "FAIL" } },
      ],
    });
  });

  it("says which column is missing and what the file has", () => {
    expect(read("Step,Result\nA,PASS\n")).toEqual({ ok: false, message: 'there is no column titled "Value (V)". The file has: Step, Result' });
    expect(read("nothing here")).toMatchObject({ ok: false });
    expect(read("")).toMatchObject({ ok: false });
  });

  it("says which cell does not fit", () => {
    expect(read("Step,Value (V),Result\nA,1,PASS\nB,abc,PASS\n")).toEqual({ ok: false, message: 'line 3, column "Value (V)": "abc" is not a number' });
    expect(read("Step,Value (V),Result\nA,,PASS\n")).toEqual({ ok: false, message: 'line 2, column "Value (V)": the cell is empty' });
    expect(read("Step,Value (V),Result\nA,1,maybe\n")).toEqual({ ok: false, message: 'line 2, column "Result": "maybe" is not one of PASS, FAIL' });
  });

  it("stops at the limit", () => {
    const text = `Step\tValue (V)\tResult\n${"A\t1\tPASS\n".repeat(10)}`;
    expect(read(text, "tab", 4)).toMatchObject({ ok: true, rows: { length: 4 } });
  });
});

describe("cellValue (A-60)", () => {
  it.each([
    ["12", { k: "int" }, 12],
    ["1.5", { k: "int" }, undefined],
    ["1.0", { k: "int" }, 1],
    ["-.5e2", { k: "float" }, -50],
    ["0x10", { k: "float" }, undefined],
    ["Infinity", { k: "float" }, undefined],
    ["Yes", { k: "bool" }, true],
    ["0", { k: "bool" }, false],
    ["maybe", { k: "bool" }, undefined],
    ["2026-12-01T08:15:00Z", { k: "timestamp" }, "2026-12-01T08:15:00.000Z"],
    ["2026-12-01 08:15:00.25+07:00", { k: "timestamp" }, "2026-12-01T01:15:00.250Z"],
    ["2026-02-31 08:15", { k: "timestamp" }, undefined],
    ["2026-12-01 25:00", { k: "timestamp" }, undefined],
    ["01/12/2026", { k: "timestamp" }, undefined],
  ])("%s as %o", (raw, ty, want) => {
    expect(cellValue(raw, ty as IrTy, ir)).toEqual(want);
  });

  it("reads a time without a zone as the PC's own", () => {
    expect(cellValue("2026/1/2 03:04:05", { k: "timestamp" } as IrTy, ir)).toBe(new Date(2026, 0, 2, 3, 4, 5).toISOString());
  });

  it("takes 5,1 for a number only where commas do not separate columns", () => {
    expect(cellValue("5,1", { k: "float" } as IrTy, ir, ";")).toBe(5.1);
    expect(cellValue("5,1", { k: "float" } as IrTy, ir, ",")).toBeUndefined();
  });
});
