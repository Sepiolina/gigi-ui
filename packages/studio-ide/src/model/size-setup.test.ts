import type { WidgetView } from "@gembarq/ir-types/edit";
import { describe, expect, it } from "vitest";
import { heightChoices, readHeight, screenGroup, setHeight, setHeightChoice, setSpanFor, widthChoices } from "./size-setup.js";

const piece = (kind: string, props: Record<string, string> = {}): WidgetView =>
  ({ kind, id: "p", props: Object.entries(props).map(([name, exprSrc]) => ({ name, exprSrc })), children: [] }) as unknown as WidgetView;

describe("heights that follow the window", () => {
  it("reads what is in use; pixels win over a share, as in the running app", () => {
    expect(readHeight(piece("PdfView"))).toEqual({ kind: "choice", id: "fill" });
    expect(readHeight(piece("DataTable"))).toEqual({ kind: "choice", id: "own" });
    expect(readHeight(piece("DataTable", { fill: "true" }))).toEqual({ kind: "choice", id: "fill" });
    expect(readHeight(piece("LogView", { size: "Size.Large", fill: "true" }))).toEqual({ kind: "choice", id: "large" });
    expect(readHeight(piece("PdfView", { size: "Size.Large", height: "500" }))).toEqual({ kind: "px", px: 500 });
    expect(readHeight(piece("Image", { height: "local.tall" }))).toEqual({ kind: "custom", src: "local.tall" });
    expect(readHeight(piece("Image", { fill: "local.big" }))).toEqual({ kind: "custom", src: "local.big" });
  });

  it("writes only what changes, and one kind of height at a time", () => {
    const table = piece("DataTable", { height: "420" });
    expect(setHeightChoice(table, "fill")).toEqual([{ prop: "fill", exprSrc: "true" }, { prop: "height", exprSrc: null }]);
    expect(setHeightChoice(table, "medium")).toEqual([{ prop: "size", exprSrc: "Size.Medium" }, { prop: "height", exprSrc: null }]);
    expect(setHeightChoice(table, "own")).toEqual([{ prop: "height", exprSrc: null }]);
    expect(setHeight(table, 420)).toEqual([]);
    expect(setHeight(table, 3)).toEqual([{ prop: "height", exprSrc: "100" }]);
    expect(setHeight(table, NaN)).toEqual([]);
    // A PDF viewer fills without a setting, and has none called `fill`.
    expect(setHeightChoice(piece("PdfView", { height: "500" }), "fill")).toEqual([{ prop: "height", exprSrc: null }]);
    expect(setHeight(piece("PdfView", { size: "Size.Medium" }), 431.6)).toEqual([{ prop: "height", exprSrc: "432" }, { prop: "size", exprSrc: null }]);
    expect(heightChoices("PdfView").some((c) => c.id === "own")).toBe(false);
  });
});

describe("a width for each group of screens", () => {
  it("knows which group a screen is in", () => {
    expect([800, 1007, 1024, 1080, 1280, 1366, 2560].map(screenGroup)).toEqual(["sm", "sm", "md", "md", "lg", "lg", "lg"]);
  });

  it("changes one group and keeps the others", () => {
    expect(setSpanFor({ sm: 12 }, "lg", 4)).toBe("{ sm: 12, lg: 4 }");
    expect(setSpanFor({ sm: 12, lg: 4 }, "md", 6)).toBe("{ sm: 12, md: 6, lg: 4 }");
    expect(setSpanFor({ sm: 12, md: 6, lg: 4 }, "lg", 6)).toBe("{ sm: 12, md: 6 }");
    expect(setSpanFor({ sm: 12, lg: 4 }, "lg", 12)).toBe("12");
    // One number is the same on every screen until one of them is changed.
    expect(setSpanFor({ sm: 4, md: 4, lg: 4 }, "sm", 12)).toBe("{ sm: 12, md: 4 }");
  });

  it("offers the widths that come out even", () => {
    expect(widthChoices(12).map((c) => c.cols)).toEqual([3, 4, 6, 8, 9, 12]);
    expect(widthChoices(4).map((c) => c.name)).toEqual(["A quarter", "Half", "Three quarters", "The whole width"]);
  });
});
