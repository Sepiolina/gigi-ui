import type { ViewModel, WidgetView } from "@gembarq/ir-types/edit";
import { describe, expect, it } from "vitest";
import { LANGUAGE_CODES, languageLabel, openTexts, searchOf, speaksBuiltin, translateCommand, translationRows, translationTrouble, wordKey } from "./languages.js";
import { publishChecks } from "./publish-check.js";

const view = {
  texts: [
    { key: "Save", text: "Save", station: "Main", needed: true },
    { key: "{1} of {2}", text: "{1} of {2}", station: "Main", needed: true },
    { key: "L-01", text: "L-01", station: "Main", needed: false },
  ],
  languages: [{ code: "th", texts: [{ key: "Save", text: "Save", translation: "บันทึก" }, { key: "DONE", text: "DONE", translation: "เสร็จ" }] }],
} as unknown as ViewModel;

describe("the Languages window (A-68)", () => {
  it("lists every text with its translation, and other words apart", () => {
    const { texts, others } = translationRows(view, "th");
    expect(texts.map((r) => r.translation)).toEqual(["บันทึก", "", ""]);
    expect(others.map((r) => r.key)).toEqual(["DONE"]);
    // A code such as L-01 is not asked for.
    expect(openTexts(view, "th")).toBe(1);
    expect(openTexts(view, "de")).toBe(2);
  });

  it("checks the values of a translation", () => {
    expect(translationTrouble("{1} of {2}", "{2} / {1}")).toBeNull();
    expect(translationTrouble("{1} of {2}", "{1}")).toEqual({ text: "Leaves out {2}: operators will not see that value.", bad: false });
    expect(translationTrouble("{1} of {2}", "{3}")?.bad).toBe(true);
    expect(translationTrouble("Save", "{1}")?.text).toContain("has no values");
    expect(translationTrouble("Save", "")).toBeNull();
  });

  it("writes a translation, or takes it out", () => {
    expect(translateCommand("th", "Save", " บันทึก ")).toMatchObject({ language: "th", texts: [{ key: "Save", translation: "บันทึก" }] });
    expect(translateCommand("th", "Save", "  ")).toMatchObject({ texts: [{ translation: null }] });
    expect(wordKey(' say "{x}" ')).toBe('say \\"{{x}}\\"');
  });

  it("names languages for authors, and each only once", () => {
    expect(languageLabel("th")).toBe("Thai (ไทย)");
    expect(languageLabel("en")).toBe("English");
    expect(new Set(LANGUAGE_CODES).size).toBe(LANGUAGE_CODES.length);
    expect([speaksBuiltin("th"), speaksBuiltin("de")]).toEqual([true, false]);
  });

  it("finds the texts of a piece", () => {
    const w = (kind: string, name: string, exprSrc: string) => ({ kind, props: [{ name, exprSrc }] }) as unknown as WidgetView;
    expect(searchOf(w("Button", "text", '"Save"'))).toBe("Save");
    expect(searchOf(w("Text", "text", '"No. {local.n} of the order"'))).toBe("of the order");
    expect(searchOf(w("Text", "text", "local.last"))).toBeNull();
    expect(searchOf(w("Image", "src", '"a.png"'))).toBeNull();
  });

  it("tells before publishing what is not translated", () => {
    const item = (open: number) => publishChecks({ errors: 0, version: "1.0.0", last: null, endpoints: [], mocks: null, languages: [{ name: "Thai (ไทย)", open }] }).find((i) => i.id === "languages");
    expect(item(0)).toMatchObject({ state: "ok" });
    expect(item(2)).toMatchObject({ state: "warn", label: "Not translated yet: 2 texts in Thai (ไทย)" });
  });
});
