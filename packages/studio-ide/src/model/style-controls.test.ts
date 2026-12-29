import { describe, expect, it } from "vitest";
import { styleControl } from "./style-controls.js";

describe("Inspector style controls (A-45)", () => {
  it("shows looks, colours and sizes as buttons that preview them", () => {
    expect(styleControl("variant", "Variant", "Button")).toMatchObject({ kind: "choice", look: "variant" });
    expect(styleControl("tone", "Expr<Tone>", "Badge")).toMatchObject({ kind: "choice", look: "tone" });
    const size = styleControl("size", "Size", "Text");
    expect(size?.kind === "choice" && size.options.map((o) => o.src)).toEqual(["Size.Small", "Size.Medium", "Size.Large", "Size.Giant"]);
  });

  it("gives a row or column its direction, alignment and spacing in words", () => {
    const dir = styleControl("direction", "String", "Flex");
    expect(dir?.options.map((o) => [o.label, o.src])).toEqual([["Side by side", '"row"'], ["Stacked", '"column"']]);
    expect(styleControl("justify", "String", "Flex")?.options.map((o) => o.label)).toContain("Spread");
    expect(styleControl("gap", "Int", "Grid")).toMatchObject({ kind: "space" });
    expect(styleControl("level", "Int", "Heading")?.options.map((o) => o.label)).toEqual(["H1", "H2", "H3", "H4"]);
  });

  it("keeps a text field only for free values", () => {
    expect(styleControl("text", "String", "Button")).toBeNull();
    expect(styleControl("direction", "String", "Grid")).toBeNull();
    expect(styleControl("busy", "Expr<Bool>", "Button")?.options.map((o) => o.label)).toEqual(["Yes", "No"]);
    expect(styleControl("pattern", "String", "TextInput")?.kind).toBe("list");
  });

  it("offers the texts a setting takes, from its descriptor", () => {
    const labels = (name: string, kind: string) => styleControl(name, "String", kind)?.options.map((o) => o.label);
    expect(labels("separator", "CsvReader")).toEqual(["Auto", "Comma", "Semicolon", "Tab", "Bar"]);
    expect(labels("fit", "PdfView")).toEqual(["Auto", "Width", "Page"]);
    expect(labels("align", "Column")).toEqual(["Left", "Center", "Right"]);
    expect(labels("motion", "Select")).toEqual(["Instant", "Fast", "Normal", "Slow"]);
    expect(labels("title", "Panel")).toBeUndefined();
  });
});
