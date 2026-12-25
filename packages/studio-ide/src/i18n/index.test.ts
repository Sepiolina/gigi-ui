import { afterEach, describe, expect, it } from "vitest";
import { dateLocale, errorText, message, said, setStudioLanguage, studioLanguage, texts, tr, trParts } from "./index.js";

const THAI = {
  Save: "บันทึก",
  "{1} steps": "{1} ขั้นตอน",
  "{1}'s {2}": "{2} ของ {1}",
  "{1} and {2}": "{1} และ {2}",
  "Wait for {1} ({2})": "รอ {1} ({2})",
  "There is no file {1}.": "ไม่มีไฟล์ {1}",
  "There is no file {1} in {2}.": "ไม่มีไฟล์ {1} ใน {2}",
  "expected {1}, found {2}": "พบ {2} ไม่ใช่ {1}",
  "a whole number": "จำนวนเต็ม",
  "a record": "เรคคอร์ด",
  "'{1}' cannot be {2}": "'{1}' เป็น {2} ไม่ได้",
  "write '\\{' for {1}": "เขียน '\\{' แทน {1}",
};

afterEach(() => setStudioLanguage("en", {}));

describe("tr", () => {
  it("shows English, and the translation when there is one", () => {
    expect(tr("{1} steps", 3)).toBe("3 steps");
    setStudioLanguage("th", THAI);
    expect(studioLanguage()).toBe("th");
    expect(tr("Save")).toBe("บันทึก");
    expect(tr("{1} steps", 3)).toBe("3 ขั้นตอน");
    expect(tr("Not in the catalog {1}", "x")).toBe("Not in the catalog x");
    // Names that every object has are not translations.
    expect(tr("toString")).toBe("toString");
  });

  it("lets a language put the values in another order, and keeps marks inside a value", () => {
    setStudioLanguage("th", THAI);
    expect(tr("{1}'s {2}", "scan", "code")).toBe("code ของ scan");
    expect(tr("{1} steps", "{1}")).toBe("{1} ขั้นตอน");
  });

  it("gives the pieces of a text, with the values that stand out", () => {
    setStudioLanguage("th", THAI);
    expect(trParts("{1}'s {2}", ["scan", "code"])).toEqual([
      { text: "code", value: true },
      { text: " ของ ", value: false },
      { text: "scan", value: true },
    ]);
    expect(trParts("{1} and {2}", ["a"], ["b"])).toEqual([
      { text: "a", value: true },
      { text: " และ b", value: false },
    ]);
  });

  it("writes dates as the PC does, or as the chosen language does", () => {
    expect(dateLocale()).toBeUndefined();
    setStudioLanguage("th", THAI);
    expect(dateLocale()).toBe("th");
  });
});

describe("texts", () => {
  it("makes a table follow the language", () => {
    const table = texts(["label", "steps"], [{ src: "Save", label: "Save", steps: ["Save", "Other"], inner: { label: "Save" } }]);
    const all = texts("all", { a: "Save" });
    setStudioLanguage("th", THAI);
    expect(table[0]).toEqual({ src: "Save", label: "บันทึก", steps: ["บันทึก", "Other"], inner: { label: "บันทึก" } });
    expect({ ...all }).toEqual({ a: "บันทึก" });
  });
});

describe("message", () => {
  it("translates finished sentences, and leaves alone what it does not know", () => {
    const text = said("There is no file {1}.", "a.pdf");
    expect(message(text)).toBe("There is no file a.pdf.");
    setStudioLanguage("th", THAI);
    expect(message(text)).toBe("ไม่มีไฟล์ a.pdf");
    expect(message("There is no file a.pdf in b.")).toBe("ไม่มีไฟล์ a.pdf ใน b");
    expect(message("write '\\{' for x")).toBe("เขียน '\\{' แทน x");
    expect(message("Save")).toBe("บันทึก");
    expect(message("The disk is full")).toBe("The disk is full");
    expect(errorText(new Error(text))).toBe("ไม่มีไฟล์ a.pdf");
    expect(errorText("Save")).toBe("บันทึก");
  });

  it("does not take half a sentence for a text with few words of its own", () => {
    setStudioLanguage("th", THAI);
    expect(message("the lid and the box")).toBe("the lid and the box");
  });

  it("translates the words among the values, but never a name in quotes", () => {
    setStudioLanguage("th", THAI);
    expect(message("expected 'Int' (a whole number), found a record")).toBe("พบเรคคอร์ด ไม่ใช่ 'Int' (จำนวนเต็ม)");
    expect(message("'a record' cannot be a record")).toBe("'a record' เป็นเรคคอร์ด ไม่ได้");
  });
});
