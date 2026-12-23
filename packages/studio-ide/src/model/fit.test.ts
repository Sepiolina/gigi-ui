import type { StationView, WidgetView } from "@gembarq/ir-types/edit";
import { describe, expect, it } from "vitest";
import { ALL_SCREENS } from "./canvas.js";
import { fitNotes, fitVerdict, gridColumns } from "./fit.js";

let n = 0;
const piece = (kind: string, props: Record<string, string>, children: WidgetView[] = []): WidgetView =>
  ({ kind, id: null, node: { path: `w${n++}`, version: 1 }, props: Object.entries(props).map(([name, exprSrc]) => ({ name, exprSrc })), children }) as unknown as WidgetView;

const small = ALL_SCREENS.find((s) => s.width === 800)!;
const large = ALL_SCREENS.find((s) => s.width === 1920)!;

describe("what does not fit on a screen (A-58)", () => {
  const input = piece("TextInput", { label: '"Serial"', span: "2" });
  const button = piece("Button", { text: '"Confirm"' });
  const row = piece("Flex", { wrap: "false" }, [button]);
  const alone = piece("Button", { text: '"Scrap"' });
  const station = { name: "S", widgets: [piece("Grid", { cols: "12" }, [input, row]), alone] } as unknown as StationView;
  const widgets = new Map([[1, input], [2, button], [3, alone]]);
  const report = (problem: "off" | "over" | "narrow", widgetId: number) => ({ problems: [{ widgetId, kind: "", problem }], windows: 1 });

  it("makes a piece wider on that group of screens only", () => {
    const [note] = fitNotes(report("narrow", 1), station, widgets, small);
    expect(note!.text).toContain("is too narrow to type in");
    expect(note!.fix).toMatchObject({ label: "Make it wider here", changes: [{ prop: "span", exprSrc: "{ sm: 4, md: 2 }" }] });
    expect(fitNotes(report("narrow", 1), station, widgets, large)[0]!.fix!.changes).toEqual([{ prop: "span", exprSrc: "{ sm: 2, lg: 4 }" }]);
  });

  it("lets the row wrap when a piece in it runs off", () => {
    const [note] = fitNotes(report("over", 2), station, widgets, small);
    expect(note!.text).toBe("Button “Confirm” covers what is next to it");
    expect(note!.fix).toMatchObject({ label: "Let the row wrap", widget: row, changes: [{ prop: "wrap", exprSrc: "true" }] });
  });

  it("offers a fix that helps several pieces once", () => {
    const other = piece("Button", { text: '"Rework"' });
    const wide = piece("Flex", {}, [button, other]);
    const notes = fitNotes(
      { problems: [1, 2].map((widgetId) => ({ widgetId, kind: "", problem: "over" as const })), windows: 1 },
      { name: "S", widgets: [wide] } as unknown as StationView,
      new Map([[1, button], [2, other]]),
      small,
    );
    expect(notes.map((n) => n.fix?.label ?? null)).toEqual(["Let the row wrap", null]);
  });

  it("offers no fix it cannot make, and skips pieces it does not know", () => {
    expect(fitNotes(report("off", 3), station, widgets, small)[0]!.fix).toBeNull();
    expect(fitNotes(report("off", 99), station, widgets, small)).toEqual([]);
  });

  it("sums a screen up in one line", () => {
    expect(fitVerdict([], { problems: [], windows: 1.01 })).toEqual({ ok: true, text: "Fits" });
    expect(fitVerdict([], { problems: [], windows: 1.42 }).text).toBe("Fits, scrolls down to 1.4 screens");
    expect(fitVerdict(fitNotes(report("off", 2), station, widgets, small), report("off", 2))).toEqual({ ok: false, text: "1 thing does not fit" });
  });

  it("reads the columns of a grid", () => {
    expect(gridColumns(piece("Grid", { cols: "4" }))).toBe(4);
    expect(gridColumns(piece("Grid", {}))).toBe(12);
    expect(gridColumns(row)).toBeNull();
  });
});
