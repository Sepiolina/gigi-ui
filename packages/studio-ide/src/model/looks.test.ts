import { BUILTIN_DESCRIPTORS } from "@gembarq/ir-types";
import { describe, expect, it } from "vitest";
import { BUILTIN_ENUMS } from "./catalog.js";
import { STANDARD_THEME, THEME_GROUPS, THEMES, TONED_WIDGETS, setThemeCommand, themeOf, toneSwatches } from "./looks.js";

const app = { node: { path: "app", version: 3 }, span: { from: 0, to: 1 }, nameSrc: '"A"', versionSrc: '"1"' } as never;

describe("app looks (A-55)", () => {
  it("offers every theme of the catalog once, in groups", () => {
    const shown = THEME_GROUPS.flatMap((g) => g.themes.map((t) => t.id));
    expect([...shown].sort()).toEqual(THEMES.map((t) => t.id).sort());
    expect(THEME_GROUPS.every((g) => g.themes.length > 1)).toBe(true);
  });

  it("falls back to the standard look as the running app does", () => {
    expect(themeOf("paper").label).toBe("Paper");
    expect(themeOf("nope").id).toBe(STANDARD_THEME);
    expect(themeOf(undefined).id).toBe(STANDARD_THEME);
  });

  it("writes a theme and drops the line for the standard one", () => {
    expect(setThemeCommand(app, "sky")).toMatchObject({ kind: "set_prop", prop: "theme", exprSrc: '"sky"' });
    expect(setThemeCommand(app, STANDARD_THEME)).toMatchObject({ exprSrc: null });
  });

  it("has a colour and words for every tone, and the catalog has no other", () => {
    for (const scheme of ["dark", "light"] as const) {
      expect(BUILTIN_ENUMS["Tone"]!.map((t) => t.toLowerCase()).sort()).toEqual(Object.keys(BUILTIN_DESCRIPTORS.tones[scheme]).sort());
      expect(toneSwatches(scheme).every((s) => /^#[0-9a-f]{6}$/.test(s.color) && !s.label.startsWith("Tone"))).toBe(true);
    }
    for (const kind of TONED_WIDGETS) expect(BUILTIN_DESCRIPTORS.widgets[kind]).toBeDefined();
  });
});
