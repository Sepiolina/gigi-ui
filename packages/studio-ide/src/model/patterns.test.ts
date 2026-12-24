import { BUILTIN_DESCRIPTORS } from "@gembarq/ir-types";
import { beforeAll, describe, expect, it } from "vitest";
import type { ViewModel } from "@gembarq/ir-types/edit";
import { LocalEngineClient } from "../engine/client.js";
import { loadWasm, readRepoFile, wasmAvailable } from "../test-utils.js";
import { insideBlock, scopeAt, suggestValue, type FieldPlace, type PlaceScope } from "./complete.js";
import { formFor, isComplete, wordsOf, wordsSource } from "./forms.js";
import { PART_PRESETS, PATTERN_PRESETS, patternFromExamples, patternFromSource, patternSource, patternTrouble, testPattern, tryParts, tryWhole } from "./patterns.js";

describe("text patterns (A-62)", () => {
  it("writes a pattern so that it reads back the same", () => {
    for (const p of ["SN-[0-9]{6}", "\\d+\\.\\d", 'say "(\\w+)"', "a\\\\b", "x\ty", "[{}]"]) expect(patternFromSource(patternSource(p))).toBe(p);
    expect(patternSource("\\bSN-[0-9]{6}")).toBe('"\\\\bSN-[0-9]{{6}}"');
  });

  it("has ready-made patterns that work", () => {
    for (const p of PATTERN_PRESETS) expect(patternTrouble(p.pattern, "whole"), p.label).toBeNull();
    for (const p of PART_PRESETS) expect(patternTrouble(p.pattern, "parts"), p.label).toBeNull();
    const line = "2026-12-01 08:15:00 SN-104233 Torque = 12.5 FAIL";
    for (const p of PART_PRESETS) expect(tryParts(p.pattern, line).hits.length, p.label).toBeGreaterThan(0);
  });

  it("makes a pattern from examples", () => {
    expect(patternFromExamples(["SN-104233"])).toBe("SN-[0-9]{6}");
    expect(patternFromExamples(["SN-104233", "SN-98"])).toBe("SN-[0-9]{2,6}");
    expect(patternFromExamples(["AB-1", "XYZ-2"])).toBe("[A-Z]{2,3}-[0-9]");
    expect(patternFromExamples(["12.5 Nm", "9.8  Nm"])).toBe("[0-9]{1,2}\\.[0-9] +Nm");
    expect(patternFromExamples(["A1", "A-1"])).toBeNull();
    expect(patternFromExamples([])).toBeNull();
    const own = ["(a) 1+1=2", "[b] 22*3?"];
    for (const e of own) expect(testPattern(patternSource(patternFromExamples([e])!), e), e).toBe(true);
  });

  it("shows what a pattern finds", () => {
    const t = tryParts("(\\w+) = ([0-9.]+)", "Torque = 12.5; Angle = 90");
    expect(t.hits).toEqual([["Torque", "12.5"], ["Angle", "90"]]);
    expect(t.pieces.map((p) => p.text).join("")).toBe("Torque = 12.5; Angle = 90");
    expect(t.pieces.map((p) => p.hit)).toEqual([0, null, 1]);
    expect(tryWhole("SN-[0-9]+", "SN-1\r\n\nXX")).toEqual([{ value: "SN-1", fits: true }, { value: "XX", fits: false }]);
    expect(tryParts("a", "a".repeat(500)).more).toBe(true);
    expect(patternTrouble("[0-9]*", "parts")).toContain("empty text");
    expect(patternTrouble("[0-9]*", "whole")).toBeNull();
    expect(patternTrouble("(", "whole")).toBe("missing ')'");
  });

  it("reads and writes a list of words", () => {
    expect(wordsOf('["FAIL", "NOT OK"]')).toBe("FAIL, NOT OK");
    expect(wordsOf("[]")).toBe("");
    expect(wordsOf('["a,b"]')).toBeNull();
    expect(wordsOf("local.words")).toBeNull();
    expect(wordsSource("FAIL, NOT OK,")).toBe('["FAIL", "NOT OK"]');
    expect(isComplete(wordsSource(" , "))).toBe(false);
  });
});

describe.runIf(wasmAvailable)("text functions in the sheet", () => {
  const src = readRepoFile("examples/mes_station_rest.gembarq");
  let view: ViewModel;
  let place: FieldPlace;
  let scan: PlaceScope;
  beforeAll(async () => {
    view = (await new LocalEngineClient(loadWasm()).open("mem://a", src)).view;
    place = insideBlock(src, view.stations[1]!.events[1]!.span);
    scan = scopeAt(view, place);
  });

  it("has a form for every yes-or-no test on a text", () => {
    const f = formFor("condition", view, scan, 'contains(code, "x")')!;
    const how = f.parts.find((p) => p.kind === "choice" && p.id === "op");
    const labels = how?.kind === "choice" ? how.options.map((o) => o.label) : [];
    expect(labels).toEqual(expect.arrayContaining(["contains", "starts with", "looks like", "fits the pattern", "contains one of"]));
    const m = f.with("op", "matches");
    expect(m).toBe("matches(code, …)");
    const blank = formFor("condition", view, scan, m)!.parts.at(-1);
    expect(blank).toMatchObject({ ty: "Pattern", fixed: true, hint: "For example SN-[0-9]{6}" });
    expect(formFor("condition", view, scan, m)!.with("value", patternSource("[0-9]{6}"))).toBe('matches(code, "[0-9]{{6}}")');
    // Another kind of test does not keep a value that is no pattern.
    expect(formFor("condition", view, scan, 'contains_any(code, ["A", "B"])')!.with("op", "like")).toBe("like(code, …)");
  });

  it("suggests every function, with a fallback where nothing may be found", () => {
    const items = suggestValue(view, place, "String", "", 0)!.items;
    for (const f of BUILTIN_DESCRIPTORS.functions) expect(items.some((i) => i.label === `${f.name}()`), f.name).toBe(true);
    expect(items.find((i) => i.label === "find()")?.insert).toBe('find(…, "SN-[0-9]+") ?? ""');
    expect(suggestValue(view, place, "String?", "", 0)!.items.find((i) => i.label === "find()")?.insert).toBe('find(…, "SN-[0-9]+")');
    expect(items.find((i) => i.label === "contains()")?.insert).toBe("contains(…, …)");
  });
});
