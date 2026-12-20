import { describe, expect, it } from "vitest";
import { LocalEngineClient } from "../engine/client.js";
import { loadWasm, wasmAvailable } from "../test-utils.js";
import { BROKEN } from "./problems.fixture.js";
import { countLabel, NO_PROBLEMS, placeProblems } from "./problems.js";

describe.runIf(wasmAvailable)("problems shown where they are (A-33)", () => {
  it("places each diagnostic on the innermost widget, event or row", async () => {
    const snap = await new LocalEngineClient(loadWasm()).open("file:///p.gembarq", BROKEN);
    const p = placeProblems(snap.view, snap.diagnostics);
    const codes = (path: string) => (p.byPath.get(path) ?? []).map((d) => d.message);
    expect(codes("station:Main/layout/#msg")).toEqual(["unresolved identifier 'nope'"]);
    expect(codes("station:Main/events/0/body/0")[0]).toMatch(/missing/);
    expect(codes("station:Main/events/0")[0]).toMatch(/no trigger 'clicked'/);
    expect(p.byStation.get("Main")).toEqual({ errors: 3, warnings: 1 }); // W5001: `n` is written, never read
    expect(p.byStation.has("Other")).toBe(false);
  });

  it("has nothing to place in a clean file", () => {
    expect(placeProblems({} as never, [])).toBe(NO_PROBLEMS);
  });
});

describe("count labels", () => {
  it("says what is there", () => {
    expect(countLabel({ errors: 1, warnings: 2 })).toBe("1 error, 2 warnings");
    expect(countLabel({ errors: 0, warnings: 0 })).toBe("No problems");
  });
});
