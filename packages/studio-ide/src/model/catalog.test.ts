import { BUILTIN_DESCRIPTORS } from "@gembarq/ir-types";
import type { StationView, ViewModel, WidgetView } from "@gembarq/ir-types/edit";
import { describe, expect, it } from "vitest";
import { actionChoices, fillTemplate, matchesWidget, quickChoices, triggerChoices, WIDGET_INFO } from "./catalog.js";
import { splitPropRows, type PropRow } from "./inspector.js";

const node = (path: string) => ({ path }) as never;
const widget = (kind: string, id: string | null, children: WidgetView[] = []): WidgetView =>
  ({ kind, id, node: node(`w/${kind}`), props: [], children }) as unknown as WidgetView;

const station = {
  name: "ShopFloor",
  node: node("s/ShopFloor"),
  widgets: [widget("Grid", null, [widget("Button", "submit"), widget("Heading", null)])],
  behaviors: [{ kind: "KeyInput", name: "scanner", node: node("b/scanner"), props: [] }],
  locals: [{ name: "message", node: node("f/message") }],
  events: [],
} as unknown as StationView;

const view = {
  stations: [{ ...station }, { ...station, name: "Login" }],
  globals: [{ name: "operator_id", node: node("g/op") }],
  behaviors: [],
  events: [],
} as unknown as ViewModel;

describe("picker catalog", () => {
  it("names every palette widget in plain words", () => {
    for (const kind of Object.keys(BUILTIN_DESCRIPTORS.widgets)) expect(WIDGET_INFO[kind]?.label, kind).toBeTruthy();
    expect(matchesWidget("DataTable", "table")).toBe(true);
    expect(matchesWidget("Heading", "title")).toBe(true);
    expect(matchesWidget("Heading", "dropdown")).toBe(false);
  });

  it("offers the triggers of named widgets, behaviors and fields in a station", () => {
    const t = triggerChoices(view, station);
    const srcs = t.map((x) => x.src);
    expect(srcs).toContain("station.enter");
    expect(srcs).toContain("submit.click");
    expect(srcs).toContain("scanner.scan(code)");
    expect(srcs).toContain("change local.message(old, new)");
    expect(srcs).toContain("change global.operator_id(old, new)");
    // Widgets without an id can't be referenced.
    expect(srcs.some((s) => s.startsWith("Heading"))).toBe(false);
    expect(t.find((x) => x.src === "scanner.scan(code)")?.label).toBe("When scanner scans a code");
    expect(triggerChoices(view, null).map((x) => x.src)).toContain("app.start");
  });

  it("offers actions with templates where a value is needed", () => {
    const a = actionChoices(view, station);
    const set = a.find((x) => x.src === "set local.message = …")!;
    expect(set.needsInput).toBe(true);
    expect(a.find((x) => x.src === "goto Login")?.needsInput).toBe(false);
    expect(a.some((x) => x.src === "goto ShopFloor")).toBe(false);
    expect(a.find((x) => x.src === "audio.play(Cue.Pass)")?.label).toBe("Play the Pass sound");
    expect(a.find((x) => x.src === "scanner.clear()")?.label).toBe("Clear scanner");
    expect(fillTemplate("set local.message = …")).toEqual({ text: "set local.message = ", cursor: 20 });
    expect(fillTemplate('toast.info("…")')).toEqual({ text: 'toast.info("")', cursor: 12 });
  });

  it("gives quick choices for booleans and built-in enums", () => {
    expect(quickChoices("Bool")?.map((c) => c.src)).toEqual(["true", "false"]);
    expect(quickChoices("Expr<Tone>")?.map((c) => c.src)).toContain("Tone.Danger");
    expect(quickChoices("Variant")?.[0]).toEqual({ label: "Primary", src: "Variant.Primary" });
    expect(quickChoices("String")).toBeNull();
  });

  it("folds the less common props under More", () => {
    const row = (name: string, exprSrc: string | null, required = false): PropRow => ({ name, exprSrc, required, unknown: false });
    const { main, more } = splitPropRows([row("text", null, true), row("span", "12"), row("variant", null), row("tone", null), row("visible", null)], ["variant"]);
    expect(main.map((r) => r.name)).toEqual(["text", "span", "variant"]);
    expect(more.map((r) => r.name)).toEqual(["tone", "visible"]);
  });
});
