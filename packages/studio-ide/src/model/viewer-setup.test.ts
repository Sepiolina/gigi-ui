import type { WidgetView } from "@gembarq/ir-types/edit";
import { describe, expect, it } from "vitest";
import { ALL_SCREENS, ownScreen } from "./canvas.js";
import { readViewerSetup, setViewerFit, setViewerHeight, setViewerSize, setViewerToolbar } from "./viewer-setup.js";

const viewer = (props: Record<string, string>): WidgetView =>
  ({ kind: "PdfView", id: "pdf", props: Object.entries(props).map(([name, exprSrc]) => ({ name, exprSrc })), children: [] }) as unknown as WidgetView;

describe("setting up the PDF viewer (A-56)", () => {
  it("reads the height, start view and buttons", () => {
    expect(readViewerSetup(viewer({ src: '"a.pdf"' }))).toEqual({ height: { kind: "choice", src: null }, fit: null, toolbar: true });
    expect(readViewerSetup(viewer({ size: "Size.Large", fit: '"page"', toolbar: "false" }))).toEqual({ height: { kind: "choice", src: "Size.Large" }, fit: '"page"', toolbar: false });
    // Pixels win over a share, as they do in the running app.
    expect(readViewerSetup(viewer({ size: "Size.Large", height: "500", fit: '"auto"' }))).toMatchObject({ height: { kind: "px", px: 500 }, fit: null });
    expect(readViewerSetup(viewer({ height: "local.tall", toolbar: "local.bar" }))).toMatchObject({ height: { kind: "custom", src: "local.tall" }, toolbar: null });
  });

  it("writes only what changes, and one kind of height at a time", () => {
    const fixed = viewer({ height: "500" });
    expect(setViewerSize(fixed, "Size.Medium")).toEqual([{ prop: "size", exprSrc: "Size.Medium" }, { prop: "height", exprSrc: null }]);
    expect(setViewerSize(fixed, null)).toEqual([{ prop: "height", exprSrc: null }]);
    expect(setViewerHeight(viewer({ size: "Size.Medium" }), 431.6)).toEqual([{ prop: "height", exprSrc: "432" }, { prop: "size", exprSrc: null }]);
    expect(setViewerHeight(fixed, 500)).toEqual([]);
    expect(setViewerHeight(fixed, 3)).toEqual([{ prop: "height", exprSrc: "160" }]);
    expect(setViewerHeight(fixed, NaN)).toEqual([]);
    expect(setViewerFit(fixed, null)).toEqual([]);
    expect(setViewerToolbar(fixed, false)).toEqual([{ prop: "toolbar", exprSrc: "false" }]);
    expect(setViewerToolbar(viewer({ toolbar: "false" }), true)).toEqual([{ prop: "toolbar", exprSrc: null }]);
  });
});

describe("screens to try a layout on (A-56)", () => {
  it("offers each size once, and one's own within limits", () => {
    expect(new Set(ALL_SCREENS.map((s) => s.label)).size).toBe(8);
    expect(ownScreen(1600, 900)).toMatchObject({ label: "1600 × 900", width: 1600, height: 900 });
    for (const [w, h] of [[100, 900], [1600, null], [1600.5, 900], [90_000, 900]] as const) expect(ownScreen(w, h)).toBeNull();
  });
});
