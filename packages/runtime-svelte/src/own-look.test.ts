import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IrApp } from "@gembarq/ir-types";
import { BUILTIN_DESCRIPTORS } from "@gembarq/ir-types";
import { FakeHost } from "@gembarq/host-bridge";
import { GembarqRuntime } from "@gembarq/runtime-core";
import { cleanup, render, waitFor } from "@testing-library/svelte";
import { afterEach, describe, expect, it } from "vitest";
import { GembarqApp } from "./components/index.js";
import { appLookStyle, colorContrast, cornerRadius, ownTone, ownToneStyle, themeNamed } from "./own-look.js";
import { spanStyleVars } from "./widget-utils.js";

// Amendment A-70: pictures, icons, colours and corners of the author's own.
const COLORS = ["#dc2626", "#facc15", "#84cc16", "#0ea5e9", "#2563eb", "#111827", "#ffffff", "#000000", "#808080", "#0f4c81"];
const PNG = "data:image/png;base64,iVBORw0KGgo=";

let id = 0;
const button = (text: string, props: Record<string, string | boolean>) => ({
  id: id++,
  kind: "Button",
  name: null,
  props: Object.fromEntries(Object.entries({ text, ...props }).map(([k, value]) => [k, { op: typeof value === "string" ? "string" : "bool", value }])),
  binds: {},
  children: [],
  src: [0, 0],
});

async function show(widgets: unknown[], app: Record<string, unknown> = {}, urls: Record<string, string> = {}): Promise<HTMLElement> {
  const host = new FakeHost();
  host.assetUrl = (path: string) => Promise.resolve(urls[path] ?? null);
  const ir = {
    ir_version: 1,
    app: { name: "Look", version: "0.1.0", lang: 1, start_station: 0, ...app },
    requires: { behaviors: [], host_capabilities: [] },
    config: [], types: [], enums: [], globals: [], apis: [],
    app_scope: { behaviors: [], handlers: [] },
    stations: [{ id: 0, name: "S", title: null, locals: [], behaviors: [], handlers: [], layout: widgets }],
    source_map: { file: "look.gembarq" },
  } as unknown as IrApp;
  const rt = new GembarqRuntime({ ir, host });
  await rt.start();
  return render(GembarqApp, { props: { runtime: rt } }).container;
}

afterEach(cleanup);

describe("a field that is locked (A-78)", () => {
  const css = fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), "themes.css"), "utf8");
  const rule = css.slice(css.indexOf(":is(:disabled, [readonly])"));
  const share = (prop: string): number => Number(new RegExp(`\\n  ${prop}: color-mix\\(in srgb, var\\([a-z-]+\\) (\\d+)%, var\\(--gembarq-surface\\)\\)`).exec(rule)![1]) / 100;
  const mix = (a: string, b: string, part: number): string =>
    `#${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * part + parseInt(b.slice(i, i + 2), 16) * (1 - part)).toString(16).padStart(2, "0")).join("")}`;

  it("is grey and can still be read in every look", () => {
    for (const { id: theme, colors } of BUILTIN_DESCRIPTORS.themes) {
      const grey = mix(colors["text-muted"]!, colors["surface"]!, share("background"));
      const words = mix(colors["text"]!, colors["surface"]!, share("color"));
      expect(colorContrast(words, grey), `words in ${theme}`).toBeGreaterThanOrEqual(4.5);
      expect(colorContrast(grey, colors["surface"]!), `grey in ${theme}`).toBeGreaterThanOrEqual(1.25);
    }
  });
});

describe("a screen that is one column (A-78)", () => {
  const column = (props: Record<string, string>, more: unknown[] = []) => [{ ...button("", props), kind: "Flex", children: [button("Middle", {})] }, ...more];
  const tall = async (layout: unknown[]): Promise<boolean> => (await show(layout)).querySelector(".gembarq-root")!.hasAttribute("data-tall");

  it("is as tall as the window only when justify needs it", async () => {
    expect(await tall(column({ direction: "column", justify: "center" }))).toBe(true);
    expect(await tall(column({ direction: "column" }))).toBe(false);
    expect(await tall(column({ direction: "row", justify: "center" }))).toBe(false);
    expect(await tall(column({ direction: "column", justify: "center" }, [button("Below", {})]))).toBe(false);
  });
});

describe("colours of the author's own", () => {
  it("stay readable in every look", () => {
    for (const theme of BUILTIN_DESCRIPTORS.themes)
      for (const color of COLORS) {
        const t = ownTone(color, theme)!;
        const at = `${color} in ${theme.id}`;
        expect(t.solid).toBe(color);
        expect(colorContrast(t.on, t.solid), `words on ${at}`).toBeGreaterThanOrEqual(4.5);
        expect(colorContrast(t.text, t.bg), `text of ${at}`).toBeGreaterThanOrEqual(4.45);
        for (const part of ["bg", "surface"]) {
          expect(colorContrast(t.text, theme.colors[part]!), `text of ${at} on ${part}`).toBeGreaterThanOrEqual(4.45);
          expect(colorContrast(t.border, theme.colors[part]!), `edge of ${at} on ${part}`).toBeGreaterThanOrEqual(4.45);
        }
      }
  });

  it("are left alone when they are not colours", () => {
    expect(ownToneStyle("red", themeNamed("sky"))).toBe("");
    expect(ownToneStyle("#12345", themeNamed("sky"))).toBe("");
    expect(cornerRadius("oval")).toBeNull();
    expect(themeNamed("nope").id).toBe("industrial-dark");
  });

  it("give the app its main colour and corners", () => {
    expect(appLookStyle({ theme: "sky" })).toBe("");
    const style = appLookStyle({ theme: "sky", color: "#0f4c81", corners: "round" });
    expect(style).toContain("--gembarq-primary:#0f4c81;--gembarq-primary-text:#ffffff;");
    expect(style).toContain("--gembarq-radius:18px;");
  });
});

describe("buttons with a picture or an icon", () => {
  it("draws the picture, and keeps the words as the name of the button", async () => {
    const c = await show([button("Bolt", { picture: "parts/bolt.png", picture_at: "only" })], {}, { "parts/bolt.png": PNG });
    await waitFor(() => expect(c.querySelector(".gembarq-btn img")?.getAttribute("src")).toBe(PNG));
    const b = c.querySelector<HTMLElement>(".gembarq-btn")!;
    expect(b.dataset["at"]).toBe("only");
    expect(b.title).toBe("Bolt");
    expect(b.querySelector(".gembarq-sr-only")?.textContent).toBe("Bolt");
  });

  it("shows the words of a button whose picture is not there", async () => {
    const c = await show([button("Nut", { picture: "nut.png", picture_at: "only" })]);
    await waitFor(() => expect(c.querySelector(".gembarq-btn-words")?.textContent).toBe("Nut"));
    expect(c.querySelector(".gembarq-btn img")).toBeNull();
  });

  it("puts a picture on top and an icon on the left, and leaves plain buttons as they were", async () => {
    const c = await show([button("A", { picture: "a.png" }), button("B", { icon: "print" }), button("C", {}), button("D", { icon: "print", wide: true, color: "#dc2626" })]);
    const [a, b, plain, d] = [...c.querySelectorAll<HTMLElement>(".gembarq-btn")];
    expect(a!.dataset["at"]).toBe("top");
    expect(b!.dataset["at"]).toBe("left");
    expect(b!.querySelector("svg path")?.getAttribute("d")).toBe(BUILTIN_DESCRIPTORS.icons.find((i) => i.name === "print")!.path);
    expect(plain!.dataset["at"]).toBeUndefined();
    expect(plain!.dataset["tone"]).toBeUndefined();
    expect(plain!.getAttribute("style")).toBeNull();
    expect(d!.dataset["wide"]).toBe("true");
    expect(d!.dataset["tone"]).toBe("own");
    expect(d!.getAttribute("style")).toContain("--tone-solid");
  });

  it("puts the look of the app on its root", async () => {
    const c = await show([button("A", {})], { theme: "sky", color: "#0f4c81", corners: "square" });
    const style = c.querySelector(".gembarq-root")?.getAttribute("style") ?? "";
    expect(style).toMatch(/--gembarq-primary: ?#0f4c81/);
    expect(style).toMatch(/--gembarq-radius: ?0px/);
  });
});

it("a width left out does not come from the box around the widget", () => {
  expect(spanStyleVars({ sm: 6 })).toBe("--gembarq-span-sm:6;--gembarq-span-md:initial;--gembarq-span-lg:initial;");
  expect(spanStyleVars({ sm: 12, lg: 4 })).toBe("--gembarq-span-sm:12;--gembarq-span-md:initial;--gembarq-span-lg:4;");
  expect(spanStyleVars({})).toBe("");
  expect(spanStyleVars(4)).toContain("--gembarq-span-lg:4;");
});

describe("button contrast across all themes and tones", () => {
  const lum = (hex: string): number => {
    const h = hex.replace("#", "");
    const c = [0, 2, 4].map((i) => {
      const v = parseInt(h.slice(i, i + 2), 16) / 255;
      return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * c[0]! + 0.7152 * c[1]! + 0.0722 * c[2]!;
  };
  const ratio = (a: string, b: string): number => {
    const l1 = lum(a);
    const l2 = lum(b);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
  };
  const scaleBrightness = (hex: string, factor: number): string => {
    const h = hex.replace("#", "");
    return `#${[0, 2, 4]
      .map((i) => Math.min(255, Math.round(parseInt(h.slice(i, i + 2), 16) * factor)).toString(16).padStart(2, "0"))
      .join("")}`;
  };

  it("keeps WCAG AA 4.5:1 for primary and secondary buttons at rest and brightness(1.08) hover across all 20 themes", () => {
    expect(BUILTIN_DESCRIPTORS.themes).toHaveLength(20);
    for (const t of BUILTIN_DESCRIPTORS.themes) {
      const c = t.colors;
      const pri = c["primary"]!;
      const priText = c["primary-text"]!;
      const sec = c["secondary"]!;
      const secText = c["secondary-text"]!;
      expect(ratio(priText, pri), `${t.id} primary rest`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(priText, scaleBrightness(pri, 1.08)), `${t.id} primary hover`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(secText, sec), `${t.id} secondary rest`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(secText, scaleBrightness(sec, 1.08)), `${t.id} secondary hover`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it("keeps WCAG AA 4.5:1 for all 9 solid tones at rest and brightness(0.88) hover in dark and light schemes", () => {
    for (const scheme of ["dark", "light"] as const) {
      const entries = Object.entries(BUILTIN_DESCRIPTORS.tones[scheme]);
      expect(entries).toHaveLength(9);
      for (const [name, tone] of entries) {
        expect(ratio("#ffffff", tone.solid), `${scheme}.${name} rest`).toBeGreaterThanOrEqual(4.5);
        expect(ratio("#ffffff", scaleBrightness(tone.solid, 0.88)), `${scheme}.${name} hover`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
