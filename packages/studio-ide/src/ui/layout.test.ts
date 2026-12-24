import { describe, expect, it } from "vitest";
import {
  DEFAULT_LAYOUT,
  LAYOUT_KEY,
  LIMITS,
  WORK_AREA,
  fitPanels,
  loadLayout,
  parseLayout,
  saveLayout,
  showTab,
  toggleBottom,
  viewModeOf,
  withViewMode,
} from "./layout.js";

describe("Studio layout", () => {
  it("falls back to the default for missing or malformed data", () => {
    expect(parseLayout(null)).toEqual(DEFAULT_LAYOUT);
    expect(parseLayout("not json")).toEqual(DEFAULT_LAYOUT);
    expect(parseLayout("[1]")).toEqual(DEFAULT_LAYOUT);
    expect(parseLayout(JSON.stringify({ leftOpen: "yes", bottomTab: "nope", leftWidth: "wide" }))).toEqual(DEFAULT_LAYOUT);
  });

  it("clamps saved sizes to the panel limits", () => {
    const l = parseLayout(JSON.stringify({ leftWidth: 5, rightWidth: 9999, bottomHeight: 300.6 }));
    expect(l.leftWidth).toBe(LIMITS.left.min);
    expect(l.rightWidth).toBe(LIMITS.right.max);
    expect(l.bottomHeight).toBe(301);
  });

  it("round-trips through storage", () => {
    const mem = new Map<string, string>();
    const storage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) };
    const l = { ...DEFAULT_LAYOUT, leftOpen: false, rightWidth: 360, bottomTab: "problems" as const };
    saveLayout(l, storage);
    expect(mem.has(LAYOUT_KEY)).toBe(true);
    expect(loadLayout(storage)).toEqual(l);
  });

  it("maps view modes to panel state and back", () => {
    for (const mode of ["design", "split", "code"] as const) {
      expect(viewModeOf(withViewMode(DEFAULT_LAYOUT, mode))).toBe(mode);
    }
    // Problems open under the canvas still counts as Design (the code is not shown).
    expect(viewModeOf(showTab(DEFAULT_LAYOUT, "problems"))).toBe("design");
  });

  it("Ctrl+J closes the panel and leaves Code mode", () => {
    const code = withViewMode(DEFAULT_LAYOUT, "code");
    const closed = toggleBottom(code);
    expect(closed.bottomOpen).toBe(false);
    expect(closed.codeOnly).toBe(false);
    expect(toggleBottom(closed).bottomOpen).toBe(true);
  });

  it("clicking the shown tab again closes the panel", () => {
    const p = showTab(DEFAULT_LAYOUT, "problems", true);
    expect(p).toMatchObject({ bottomOpen: true, bottomTab: "problems" });
    expect(showTab(p, "problems", true).bottomOpen).toBe(false);
    expect(showTab(p, "problems").bottomOpen).toBe(true);
  });

  it("makes panels smaller in a small window and gives the size back with the room (A-63)", () => {
    const l = { ...DEFAULT_LAYOUT, leftWidth: 320, rightWidth: 420, bottomHeight: 480 };
    const both = { left: true, right: true };
    expect(fitPanels(l, { width: 1600, height: 1000 }, both)).toEqual({ left: 320, right: 420, bottom: 480 });
    const small = fitPanels(l, { width: 1024, height: 700 }, both);
    expect(1024 - small.left - small.right).toBeGreaterThanOrEqual(WORK_AREA.width);
    expect(small.right).toBeGreaterThanOrEqual(LIMITS.right.min);
    expect(700 - small.bottom).toBeGreaterThanOrEqual(WORK_AREA.height);
    // A closed column takes no room.
    expect(fitPanels(l, { width: 1024, height: 700 }, { left: true, right: false }).left).toBe(320);
  });
});
