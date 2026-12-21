import { describe, expect, it } from "vitest";
import { MemoryRecords, isPlainRecordFileName } from "./memory-records.js";

const spec = (file: string, limit: number) => ({ scopeId: "s", epoch: 1, file, limit });

describe("MemoryRecords (A-44)", () => {
  it("returns the newest rows first and counts all of them", async () => {
    const r = new MemoryRecords();
    for (const n of [1, 2, 3]) await r.append("checks", { n });
    const page = await r.load(spec("checks", 2));
    expect(page).toEqual({ rows: [{ n: 3 }, { n: 2 }], count: 3 });
    expect(await r.readAll("checks")).toEqual([{ n: 1 }, { n: 2 }, { n: 3 }]);
    expect(await r.load(spec("other", 10))).toEqual({ rows: [], count: 0 });
  });

  it("refuses names that are not plain", async () => {
    expect(isPlainRecordFileName("torque_checks-2")).toBe(true);
    for (const bad of ["", "../x", "a b", "a/b", "x".repeat(65)]) {
      expect(isPlainRecordFileName(bad)).toBe(false);
    }
    await expect(new MemoryRecords().append("../x", {})).rejects.toThrow(/plain/);
  });

  it("keeps a saved row as it was when saved", async () => {
    const r = new MemoryRecords();
    const row = { n: 1 };
    await r.append("checks", row);
    row.n = 2;
    expect(r.rows("checks")).toEqual([{ n: 1 }]);
  });
});
