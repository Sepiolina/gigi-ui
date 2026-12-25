import { readdirSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import type { ViewModel } from "@gembarq/ir-types/edit";
import { LocalEngineClient } from "../engine/client.js";
import { setStudioLanguage } from "../i18n/index.js";
import th from "../i18n/th.json" with { type: "json" };
import { loadWasm, readRepoFile, repoRoot, wasmAvailable } from "../test-utils.js";
import { ownScreen, palette } from "./canvas.js";
import { actionChoices, conditionChoices, fillTemplate, triggerBinders, triggerChoices, type PickItem } from "./catalog.js";
import { insideBlock, scopeAt, suggestIn, usedBefore } from "./complete.js";
import { askChoices, choicesOf, formFor } from "./forms.js";
import { PART_PRESETS, PATTERN_PIECES, PATTERN_PRESETS } from "./patterns.js";
import { projectSlug, scaffoldProject } from "./project.js";
import { fillScreen, MAIN_TRIGGER, readyPiece, starterAppSource } from "./starters.js";
import { SCREEN_TEMPLATES } from "./templates.js";

/** What Studio can put in an app, and the words it shows for it. */
interface Offered {
  readonly written: unknown;
  readonly words: string[];
}

const sources = (items: readonly PickItem[]): string[] => items.flatMap((i) => [i.src, fillTemplate(i.src).text]);

/** Everything that the lists, forms and ready-made pieces of Studio offer for an app. */
function offered(view: ViewModel, text: string): Offered {
  const words: string[] = [];
  const written: unknown[] = [];
  const list = (items: readonly PickItem[]): void => {
    words.push(...items.map((i) => i.label));
    written.push(sources(items));
  };
  for (const s of view.stations) {
    list(triggerChoices(view, s));
    list(actionChoices(view, s));
    for (const it of palette()) written.push(readyPiece(it.spec, view, s));
    for (const t of SCREEN_TEMPLATES) written.push(fillScreen(text, view, s, t));
    for (const what of ["condition", "action"] as const) written.push(usedBefore(view, s, what).map((u) => u.src).sort());
    for (const ev of s.events) {
      const place = insideBlock(text, ev.span);
      const scope = scopeAt(view, place);
      const given = triggerBinders(view, s, ev.triggerSrc);
      written.push(given);
      list(conditionChoices(view, s, given));
      list(askChoices(view, scope));
      for (const draft of ["", "local.", "set "]) written.push(suggestIn(view, place, draft, draft.length)?.items.map((i) => i.insert));
      for (const [what, items] of [["condition", conditionChoices(view, s, given)], ["action", actionChoices(view, s)]] as const) {
        for (const { src } of items) {
          const form = formFor(what, view, scope, src);
          for (const p of form?.parts ?? []) {
            if (p.kind === "choice") written.push(p.options.map((o) => form!.with(p.id, o.src)));
            else if (p.kind === "value") written.push(choicesOf(view, p.ty)?.map((o) => form!.with(p.id, o.src)));
          }
        }
      }
    }
  }
  return { written, words };
}

/** What Studio writes without an app: new apps, ready-made screens and patterns. */
function made(): unknown {
  return [
    SCREEN_TEMPLATES.map((t) => [projectSlug(t.app), starterAppSource(t)]),
    scaffoldProject("Line 7", { aiGuide: true }),
    Object.values(MAIN_TRIGGER).map((m) => [m.trigger, m.binders]),
    [...PATTERN_PRESETS, ...PART_PRESETS].map((p) => p.src),
    PATTERN_PIECES.map((p) => p.put),
    ownScreen(1000, 700)?.width,
  ];
}

const plain = (v: unknown): unknown => JSON.parse(JSON.stringify(v));

describe("Studio in another language writes the same app (A-69)", () => {
  afterAll(() => setStudioLanguage("en", {}));

  it("for new apps and ready-made screens", () => {
    setStudioLanguage("en", {});
    const english = plain(made());
    setStudioLanguage("th", th);
    expect(plain(made())).toEqual(english);
  });

  describe.runIf(wasmAvailable)("for what the lists and forms offer", () => {
    const apps = readdirSync(`${repoRoot}/examples`).filter((f) => f.endsWith(".gembarq"));

    it.each(apps)("in %s", async (file) => {
      const text = readRepoFile(`examples/${file}`);
      const engine = new LocalEngineClient(loadWasm());
      setStudioLanguage("en", {});
      const english = offered((await engine.open("file:///a.gembarq", text)).view, text);
      setStudioLanguage("th", th);
      await engine.setTexts(th);
      const thai = offered((await engine.open("file:///b.gembarq", text)).view, text);
      expect(plain(thai.written)).toEqual(plain(english.written));
      expect(thai.words.filter((w, i) => w === english.words[i])).toEqual([]);
    });
  });
});
