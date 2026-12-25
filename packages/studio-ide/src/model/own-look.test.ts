import { BUILTIN_DESCRIPTORS } from "@gembarq/ir-types";
import type { ViewModel } from "@gembarq/ir-types/edit";
import { afterEach, describe, expect, it } from "vitest";
import { setStudioLanguage } from "../i18n/index.js";
import th from "../i18n/th.json";
import { LocalEngineClient } from "../engine/client.js";
import { loadWasm, wasmAvailable } from "../test-utils.js";
import { assetRefs } from "./assets.js";
import { CORNERS, READY_COLORS, findIcons, iconLabel, iconNamed, isStyleProp, propFormat, usedColors } from "./own-look.js";

afterEach(() => setStudioLanguage("en", {}));

describe("pictures, icons and colours (A-70)", () => {
  it("finds icons by name, by what they stand for, and in the author's language", () => {
    expect(findIcons("")).toHaveLength(BUILTIN_DESCRIPTORS.icons.length);
    expect(findIcons(" PRINT ").map((i) => i.name)).toContain("print");
    expect(findIcons("zebra crossing")).toEqual([]);
    for (const i of BUILTIN_DESCRIPTORS.icons) expect(findIcons(i.words.split(" ")[0]!).map((x) => x.name), i.name).toContain(i.name);
    setStudioLanguage("th", th as Record<string, string>);
    expect(iconLabel("print")).toBe("พิมพ์");
    expect(findIcons("พิมพ์").map((i) => i.name)).toContain("print");
  });

  it("knows what a setting holds", () => {
    expect(propFormat("Button", "picture")).toBe("picture");
    expect(propFormat("Button", "icon")).toBe("icon");
    expect(propFormat("Panel", "color")).toBe("color");
    expect(propFormat("PdfView", "src")).toBe("pdf");
    expect(propFormat("Button", "text")).toBeUndefined();
    expect(propFormat(undefined, "color")).toBeUndefined();
    expect(iconNamed("nope")).toBeUndefined();
    expect(isStyleProp("corners") && !isStyleProp("text")).toBe(true);
  });

  it("offers colours that can be told apart, and every corner of the catalog", () => {
    expect(new Set(READY_COLORS.map((c) => c.color)).size).toBe(READY_COLORS.length);
    expect(READY_COLORS.every((c) => /^#[0-9a-f]{6}$/.test(c.color))).toBe(true);
    expect(CORNERS.map((c) => c.label)).toEqual(["Square", "Soft", "Round"]);
  });

  it.runIf(wasmAvailable)("lists the colours and pictures an app uses", async () => {
    const source = `app "A" version "0.1.0" start S {
  lang = 1
  color = "#0F4C81"
}

station S {
  title = "S"

  layout {
    Grid(cols: 12) {
      Button#a(text: "A", picture: "parts/a.png", color: "#dc2626")
      Panel(title: "P", color: "#DC2626") { Image(src: "b.png") }
      Button#c(text: "C", tone: Tone.Teal)
    }
  }
}
`;
    const engine = new LocalEngineClient(loadWasm());
    const { view } = (await engine.open("mem://own", source)) as { view: ViewModel };
    expect(usedColors(view)).toEqual(["#dc2626", "#0f4c81"]);
    expect(assetRefs(view).sort()).toEqual(["b.png", "parts/a.png"]);
  });
});
