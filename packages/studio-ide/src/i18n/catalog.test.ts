import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { message, setStudioLanguage, STUDIO_LANGUAGES, type Catalog } from "./index.js";
import { allTexts, compilerTexts, parserMessages } from "./keys.js";

const HERE = import.meta.dirname;
const FIXTURES = join(HERE, "../../../../tests/fixtures/sema");

/** Loads what has tables of texts, so that they are all in the list. */
async function loadTables(): Promise<void> {
  const files = ["apptest", "editor", "model", "preview", "ui"].flatMap((d) => readdirSync(join(HERE, "..", d)).map((f) => join(HERE, "..", d, f)));
  for (const f of files) if (/\.(ts|svelte)$/.test(f) && !/\.(test|fixture)\./.test(f)) await import(/* @vite-ignore */ f);
}

/** What the compiler says about the apps in the test fixtures: messages, notes and help. */
function compilerMessages(): string[] {
  const out = new Set<string>();
  for (const f of readdirSync(FIXTURES).filter((f) => f.endsWith(".snap"))) {
    for (const m of readFileSync(join(FIXTURES, f), "utf8").matchAll(/^(?:(?:error|warning)\[\w+\]: | *= (?:help|note): )(.+)$/gm)) out.add(m[1]!);
  }
  return [...out];
}

/** The `{1}` and `{name}` of a text, and how often it switches bold and code on and off. */
function shape(text: string): string {
  const holes = [...new Set(text.match(/\{(?:\d+|name)\}/g))].sort();
  return [...holes, `** ${text.split("**").length - 1}`, `\` ${text.split("`").length - 1}`].join(" ");
}

describe.each(STUDIO_LANGUAGES.filter((l) => l.code !== "en"))("Studio in $name", ({ code }) => {
  const catalog = JSON.parse(readFileSync(join(HERE, `${code}.json`), "utf8")) as Catalog;
  let texts = new Map<string, string>();
  beforeAll(async () => {
    await loadTables();
    texts = allTexts();
  }, 60_000);

  it("has every text of Studio", () => {
    expect([...texts].filter(([t]) => !Object.hasOwn(catalog, t)).map(([t, where]) => `${where}: ${JSON.stringify(t)}`)).toEqual([]);
  });

  it("has no text that Studio no longer uses", () => {
    const compiler = compilerTexts();
    expect(Object.keys(catalog).filter((t) => !texts.has(t) && !compiler.has(t))).toEqual([]);
  });

  it("keeps the values and marks of every text", () => {
    expect(Object.entries(catalog).filter(([en, own]) => own.trim() === "" || shape(en) !== shape(own))).toEqual([]);
  });

  it("knows what the compiler says about a mistake", () => {
    setStudioLanguage(code, catalog);
    const same = [...compilerMessages(), ...parserMessages()].filter((m) => message(m) === m);
    setStudioLanguage("en", {});
    expect(same).toEqual([]);
  });
});
