import { describe, expect, it } from "vitest";
import { memoryStorage } from "../test-utils.js";
import { DEFAULT_HELPER } from "../model/helper.js";
import { DIAGRAM_STYLE_KEY, loadDensity, loadDiagramStyle, loadHelper, loadHelperOn, saveHelperOn, saveDiagramStyle, loadRecent, saveHelper, RECENT_KEY, RECENT_MAX, saveDensity, saveRecent, shortFolder, withoutRecent, withRecent } from "./prefs.js";

describe("recent files (A-33)", () => {
  it("keeps the newest first, without duplicates or unsaved files", () => {
    let list = withRecent([], { path: "/a/x.gembarq", name: "x.gembarq" }, 1);
    list = withRecent(list, { path: "/a/y.gembarq", name: "y.gembarq" }, 2);
    list = withRecent(list, { path: "/a/x.gembarq", name: "x.gembarq" }, 3);
    list = withRecent(list, { path: "", name: "new.gembarq" }, 4);
    expect(list.map((r) => r.name)).toEqual(["x.gembarq", "y.gembarq"]);
    expect(withoutRecent(list, "/a/x.gembarq").map((r) => r.name)).toEqual(["y.gembarq"]);
    for (let i = 0; i < 20; i++) list = withRecent(list, { path: `/f${i}`, name: `f${i}` }, i);
    expect(list).toHaveLength(RECENT_MAX);
  });

  it("survives junk in storage", () => {
    const s = memoryStorage();
    s.setItem(RECENT_KEY, "{not json");
    expect(loadRecent(s)).toEqual([]);
    s.setItem(RECENT_KEY, JSON.stringify([{ path: 1 }, { path: "/a", name: "a", at: 1 }]));
    expect(loadRecent(s)).toEqual([{ path: "/a", name: "a", at: 1 }]);
    saveRecent([{ path: "/b", name: "b", at: 2 }], s);
    expect(loadRecent(s)[0]?.name).toBe("b");
  });

  it("shortens folders for the second line", () => {
    expect(shortFolder("/home/me/lines/line7/line7.gembarq")).toBe("…/lines/line7");
    expect(shortFolder("C:\\work\\line7.gembarq")).toBe("C:/work");
    expect(shortFolder("line7.gembarq")).toBe("");
  });
});

describe("density", () => {
  it("defaults to comfortable and remembers compact", () => {
    const s = memoryStorage();
    expect(loadDensity(s)).toBe("comfortable");
    saveDensity("compact", s);
    expect(loadDensity(s)).toBe("compact");
  });
});

describe("diagram style (A-37)", () => {
  it("defaults to modern, remembers official and ignores junk", () => {
    const s = memoryStorage();
    expect(loadDiagramStyle(s)).toBe("modern");
    saveDiagramStyle("official", s);
    expect(loadDiagramStyle(s)).toBe("official");
    s.setItem(DIAGRAM_STYLE_KEY, "fancy");
    expect(loadDiagramStyle(s)).toBe("modern");
  });
});

describe("helper settings (A-36)", () => {
  it("is off until it is turned on (A-51)", () => {
    const s = memoryStorage();
    expect(loadHelperOn(s)).toBe(false);
    saveHelperOn(true, s);
    expect(loadHelperOn(s)).toBe(true);
    saveHelperOn(false, s);
    expect(loadHelperOn(s)).toBe(false);
  });

  it("keeps a local server and refuses others", () => {
    const s = memoryStorage();
    expect(loadHelper(s)).toEqual(DEFAULT_HELPER);
    saveHelper({ url: "http://127.0.0.1:8080/v1", model: "tiny" }, s);
    expect(loadHelper(s)).toEqual({ url: "http://127.0.0.1:8080/v1", model: "tiny" });
    saveHelper({ url: "http://example.com/v1", model: "tiny" }, s);
    expect(loadHelper(s)).toEqual(DEFAULT_HELPER);
    s.setItem("gembarq.studio.helper", "{junk");
    expect(loadHelper(s)).toEqual(DEFAULT_HELPER);
  });
});
