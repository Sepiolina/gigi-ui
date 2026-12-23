import type { WidgetView } from "@gembarq/ir-types/edit";
import { describe, expect, it } from "vitest";
import { ALL_SCREENS, ownScreen } from "./canvas.js";
import { readViewerSetup, setViewerFit, setViewerToolbar } from "./viewer-setup.js";

const viewer = (props: Record<string, string>): WidgetView =>
  ({ kind: "PdfView", id: "pdf", props: Object.entries(props).map(([name, exprSrc]) => ({ name, exprSrc })), children: [] }) as unknown as WidgetView;

describe("setting up the PDF viewer (A-56)", () => {
  it("reads the start view and buttons", () => {
    expect(readViewerSetup(viewer({ src: '"a.pdf"' }))).toEqual({ fit: null, toolbar: true });
    expect(readViewerSetup(viewer({ fit: '"page"', toolbar: "false" }))).toEqual({ fit: '"page"', toolbar: false });
    expect(readViewerSetup(viewer({ fit: '"auto"', toolbar: "local.bar" }))).toEqual({ fit: null, toolbar: null });
  });

  it("writes only what changes", () => {
    const fixed = viewer({ height: "500" });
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
