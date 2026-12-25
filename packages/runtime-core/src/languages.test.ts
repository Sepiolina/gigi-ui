import { FakeHost } from "@gembarq/host-bridge";
import type { IrApp, IrExpr } from "@gembarq/ir-types";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { BUILTIN_LANGUAGES, builtinMessage, builtinText } from "./builtin-texts.js";
import { VirtualClock } from "./clock.js";
import { GembarqRuntime, type RuntimeOptions } from "./engine.js";
import { AppLanguages, languageName, matchLanguage } from "./languages.js";
import { formatValue } from "./value.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const golden = fs.readFileSync(path.join(root, "tests/fixtures/ir/count_boxes.snap"), "utf8");
const ir = JSON.parse(golden.slice(golden.indexOf("\n{") + 1)) as IrApp;

function boot(options: Partial<RuntimeOptions> = {}): GembarqRuntime {
  const rt = new GembarqRuntime({ ir, host: new FakeHost(), clock: new VirtualClock(), ...options });
  rt.start();
  return rt;
}

/** What the setting `prop` of a widget shows. */
function shows(rt: GembarqRuntime, kind: string, prop: string): string {
  const find = (ws: IrApp["stations"][number]["layout"]): IrExpr | undefined => {
    for (const w of ws) {
      const e = w.kind === kind ? w.props[prop] : find(w.children);
      if (e) return e;
    }
    return undefined;
  };
  return formatValue(rt.evalText(find(rt.getCurrentStationDef()!.layout)!));
}

const settle = () => new Promise((r) => setTimeout(r, 0));

describe("an app in several languages (A-68)", () => {
  it("shows its own language, the one of the PC, or the one that is picked", () => {
    const rt = boot();
    expect(rt.languages).toEqual(["en", "th"]);
    expect([rt.language, shows(rt, "Heading", "text")]).toEqual(["en", "Line L-01"]);
    rt.setLanguage("th");
    expect([rt.language, shows(rt, "Heading", "text")]).toEqual(["th", "สายการผลิต L-01"]);
    // One the app does not have changes nothing.
    rt.setLanguage("de");
    expect(rt.language).toBe("th");
    expect(boot({ language: "th-TH" }).language).toBe("th");
    expect(boot({ language: "de" }).language).toBe("en");
    // An edit in Studio keeps it.
    expect(boot({ resume: rt.snapshotState() }).language).toBe("th");
  });

  it("keeps values in the language of the app", () => {
    const rt = boot({ language: "th" });
    rt.emitWidgetEvent("count_good", "click");
    expect(rt.getLocal("last")).toBe("The box is counted");
    expect(shows(rt, "StatusBanner", "text")).toBe("นับกล่องแล้ว");
    expect(shows(rt, "ProgressBar", "label")).toBe("1 จาก 40 กล่อง");
    expect(rt.evalPureExpr({ op: "string", value: "Box damaged" })).toBe("Box damaged");
    expect(rt.translate("Box damaged")).toBe("กล่องเสียหาย");
    expect(rt.translate("B-17")).toBe("B-17");
  });

  it("translates popups and messages, and the event still gets the answer it names", async () => {
    const rt = boot({ language: "th" });
    rt.emitWidgetEvent("hold", "click");
    expect(rt.alert).toMatchObject({
      title: "กักกล่องนี้ใช่ไหม",
      message: "กล่องเสียหาย วางกล่องบนพาเลทสีแดง",
      buttons: ["Hold it", "Go back"],
      labels: ["กักไว้", "ย้อนกลับ"],
    });
    rt.pressAlert(rt.alert!.id, 0);
    await settle();
    expect(rt.getLocal("held")).toBe(1);

    for (let i = 0; i < 40; i++) rt.emitWidgetEvent("count_good", "click");
    expect(rt.toasts.at(-1)?.text).toBe("ครบ 40 กล่องแล้ว");
  });
});

describe("what is shown of an expression", () => {
  const lit = (value: string): IrExpr => ({ op: "string", value });
  const app = {
    ...ir,
    languages: [
      {
        code: "th",
        texts: { Yes: "ใช่", No: "ไม่", Done: "เสร็จ" },
        templates: { "{1}: {2}": [{ part: "value", index: 1 }, { part: "lit", text: " ← " }, { part: "value", index: 0 }] },
      },
    ],
  } as IrApp;
  const rt = boot({ ir: app, language: "th" });
  const shown = (e: IrExpr) => rt.evalText(e);

  it("follows the branch that is taken, and leaves conditions alone", () => {
    const eq: IrExpr = { op: "bin_op", operator: "==", lhs: lit("Yes"), rhs: lit("Yes") } as IrExpr;
    expect(shown({ op: "if", cond: eq, then_expr: lit("Yes"), else_expr: lit("No") })).toBe("ใช่");
    expect(shown({ op: "coalesce", lhs: { op: "null" }, rhs: lit("No") } as IrExpr)).toBe("ไม่");
    expect(shown({ op: "bin_op", operator: "+", lhs: lit("Yes"), rhs: lit("!") } as IrExpr)).toBe("ใช่!");
    expect(shown({ op: "list", items: [lit("Yes"), lit("x")] })).toEqual(["ใช่", "x"]);
    expect(shown({ op: "record", fields: { label: lit("No"), value: { op: "int", value: 2 } } } as IrExpr)).toEqual({ label: "ไม่", value: 2 });
  });

  it("puts the values of a text where the translation has them, translated too", () => {
    const parts = [
      { part: "expr", expr: { op: "int", value: 7 } },
      { part: "lit", text: ": " },
      { part: "expr", expr: lit("Done") },
    ];
    expect(shown({ op: "interp", key: "{1}: {2}", parts } as IrExpr)).toBe("เสร็จ ← 7");
    // Without a translation of its own, its values still have theirs.
    expect(shown({ op: "interp", parts } as IrExpr)).toBe("7: เสร็จ");
  });

  it("shows a part that cannot be worked out as a dash", () => {
    const zero: IrExpr = { op: "bin_op", operator: "/", numeric: "int", lhs: { op: "int", value: 1 }, rhs: { op: "int", value: 0 } } as IrExpr;
    expect(shown({ op: "interp", parts: [{ part: "expr", expr: zero }] } as IrExpr)).toBe("–");
  });
});

describe("what Gembarq says itself", () => {
  it("fills in values, and falls back to English", () => {
    expect(builtinText("th", "{1} of {2}", [2, 5])).toBe("2 จาก 5");
    expect(builtinText("de", "{1} of {2}", [2, 5])).toBe("2 of 5");
  });

  it("knows its own sentences again after the app kept them", () => {
    expect(builtinMessage("th", "No connection to the server")).toBe("เชื่อมต่อเซิร์ฟเวอร์ไม่ได้");
    expect(builtinMessage("th", "The server answered 503 (server busy)")).toBe("เซิร์ฟเวอร์ตอบกลับ 503 (เซิร์ฟเวอร์ไม่ว่าง)");
    expect(builtinMessage("th", "The server answered 418")).toBe("เซิร์ฟเวอร์ตอบกลับ 418");
    expect(builtinMessage("th", "Order 7 is locked")).toBeNull();
    // A word of a button is not a sentence: an app that shows "Open" as a status means its own.
    expect(builtinMessage("th", "Open")).toBeNull();
  });

  it("has every value of a text in every language", () => {
    const values = (s: string) => [...s.matchAll(/\{\d\}/g)].map((m) => m[0]).sort();
    for (const language of BUILTIN_LANGUAGES) {
      for (const text of ["Zoom {1}%. Show at real size", "the newest {1} of {2} files", "The server answered {1} ({2})"] as const) {
        expect(values(builtinText(language, text))).toEqual(values(text));
      }
    }
  });

  it("follows the PC in an app without translations", () => {
    const { languages: _, ...plain } = ir;
    const l = new AppLanguages(plain as IrApp, "th");
    expect([l.current, l.say("Search files", [])]).toEqual(["en", "ค้นหาไฟล์"]);
    expect(new AppLanguages(plain as IrApp).say("Search files", [])).toBe("Search files");
  });
});

it("finds the nearest language, and its name", () => {
  expect(matchLanguage("th_TH", ["en", "th"])).toBe("th");
  expect(matchLanguage("pt", ["en", "pt-BR"])).toBe("pt-BR");
  expect(matchLanguage("pt-BR", ["pt-PT", "pt-BR"])).toBe("pt-BR");
  expect(matchLanguage("de", ["en", "th"])).toBeNull();
  expect([languageName("th"), languageName("en")]).toEqual(["ไทย", "English"]);
});
