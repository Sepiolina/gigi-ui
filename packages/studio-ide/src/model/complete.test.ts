import { beforeAll, describe, expect, it } from "vitest";
import type { ViewModel } from "@gembarq/ir-types/edit";
import { LocalEngineClient } from "../engine/client.js";
import { loadWasm, readRepoFile, wasmAvailable } from "../test-utils.js";
import { documentWords, matchScore, rankSuggestions, suggestAt, suggestIn, typeWords, usedBefore } from "./complete.js";

const src = readRepoFile("examples/mes_station_rest.gembarq");

describe("matching", () => {
  it("puts exact and leading matches first and finds letters in order", () => {
    expect(matchScore("local.badge", "badge")).toBeGreaterThan(matchScore("local.badge", "adge"));
    expect(matchScore("local.badge", "lbdg")).toBeGreaterThan(0);
    expect(matchScore("local.badge", "xyz")).toBe(-1);
    const items = ["goto", "log", "global.line"].map((label) => ({ label, insert: label, kind: "word" as const, boost: 0 }));
    expect(rankSuggestions(items, "lo").map((x) => x.label)[0]).toBe("log");
  });
  it("lists words already in the file, but not the one being typed", () => {
    expect(documentWords("badge line badge bad", new Set(["line"]), 20)).toEqual(["badge"]);
  });
  it("says types in plain words", () => {
    expect(typeWords("List<String>?")).toBe("list of text, can be empty");
  });
});

describe.runIf(wasmAvailable)("suggestions", () => {
  let view: ViewModel;
  beforeAll(async () => {
    view = (await new LocalEngineClient(loadWasm()).open("mem://a", src)).view;
  });

  /** Labels offered where `|` stands after replacing `anchor` with `typed`. */
  function at(anchor: string, typed: string): string[] {
    const i = src.indexOf(anchor);
    expect(i, anchor).toBeGreaterThanOrEqual(0);
    const cut = typed.indexOf("|");
    const text = src.slice(0, i) + typed.replace("|", "") + src.slice(i);
    const r = suggestAt(view, text, i + cut);
    if (!r) return [];
    return rankSuggestions(r.items, text.slice(r.from, r.to)).map((x) => x.label);
  }

  it("knows this screen's values and not another screen's", () => {
    const l = at("set local.badge = code", "set local.|\n");
    expect(l).toEqual(["badge", "line", "error"]);
    expect(at("banner_reset.stop()", "set local.|\n")).toContain("phase");
  });

  it("offers a trigger's own values, typed", () => {
    const l = at("banner_reset.stop()", "set local.active_item = |\n");
    // `code` is text; it comes before values of other kinds.
    expect(l).toContain("code");
    expect(l.indexOf("code")).toBeLessThan(l.indexOf("local.phase"));
    expect(l).toEqual(expect.arrayContaining(["op", "line", "none"]));
  });

  it("offers the choices of an enum value", () => {
    expect(at("banner_reset.stop()", "set local.phase = |\n").slice(0, 2)).toEqual(["Phase.Idle", "Phase.Submitting"]);
    expect(at("banner_reset.stop()", "set local.phase = Phase.|\n")).toEqual(["Idle", "Submitting", "Pass", "Fail"]);
    expect(at("banner_reset.stop()", "when local.phase == |\n")[0]).toBe("Phase.Idle");
  });

  it("knows what a server answer holds", () => {
    expect(at("set global.scans_today += 1", "set local.message = r.|\n")).toEqual(["serial", "verdict", "message"]);
    expect(at("set local.items = list", "for x in list {\n x.|\n}\n")).toContain("operation");
  });

  it("offers events, actions and screens", () => {
    expect(at("on banner_reset.tick {", "on |\n")).toEqual(expect.arrayContaining(["scanner.scan(code)", "refresh.tick", "station.enter"]));
    expect(at("on banner_reset.tick {", "on scanner.|\n").sort()).toEqual(["hotkey", "scan"]);
    expect(at("banner_reset.stop()", "goto |\n")).toEqual(["Login"]);
    expect(at("banner_reset.stop()", "banner_reset.|\n")).toEqual(expect.arrayContaining(["start", "stop", "restart"]));
  });

  it("offers settings not written yet, and their choices", () => {
    const l = at('variant: Variant.Primary', "|, ");
    expect(l).toContain("enabled");
    expect(l).not.toContain("text");
    expect(at("Variant.Primary", "|").slice(0, 2)).toEqual(["Variant.Primary", "Variant.Secondary"]);
  });

  it("writes out a request", () => {
    const i = src.indexOf("banner_reset.stop()");
    const text = src.slice(0, i) + "match await Mes.sc\n" + src.slice(i);
    const r = suggestAt(view, text, i + "match await Mes.sc".length)!;
    expect(r.items.find((x) => x.label === "scan")!.insert).toBe("scan({ serial: …, operator_id: …, line_id: … })");
  });

  it("offers rows for the answers of a match", () => {
    const l = at("Err(Timeout) =>", "|\n");
    expect(l).toEqual(expect.arrayContaining(["Ok(r)", "Err(e)", "Err(Timeout)", "_"]));
  });

  it("completes values inside a text and stays quiet in plain text and comments", () => {
    expect(at("banner_reset.stop()", 'set local.message = "Got {co|}"\n')[0]).toBe("code");
    expect(at("banner_reset.stop()", 'set local.message = "co|"\n')).toEqual([]);
    expect(at("banner_reset.stop()", "// co|\n")).toEqual([]);
  });

  it("offers a table row's fields", () => {
    expect(at("value: row.operation", "tone: row.|, ")).toEqual(["serial", "status", "operation", "updated_at"]);
  });

  it("offers the texts a setting takes", () => {
    expect(at("value: row.operation", "align: |, ").slice(0, 3)).toEqual(['"left"', '"center"', '"right"']);
  });

  it("serves a small field as if its text stood in the file", () => {
    const ev = view.stations[1]!.events[1]!;
    const place = { before: src.slice(0, ev.span.to - 1) + "\nwhen " };
    const r = suggestIn(view, place, "co", 2)!;
    expect([r.from, r.to]).toEqual([0, 2]);
    expect(rankSuggestions(r.items, "co")[0]!.label).toBe("code");
  });

  it("remembers conditions and actions that fit this screen", () => {
    const login = view.stations[0]!;
    const acts = usedBefore(view, login, "action").map((x) => x.src);
    expect(acts).toContain("audio.play(Cue.Fail)");
    expect(acts).not.toContain("set local.phase = Phase.Fail");
    expect(usedBefore(view, login, "condition")).toEqual([{ src: 'local.badge == ""', words: "the badge is empty" }]);
  });
});
