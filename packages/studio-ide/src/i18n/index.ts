/**
 * The language of Studio itself (A-69). The English text is the name of its translation, with
 * `{1}`, `{2}` for the values in it, as in the apps people make (A-68). A text without a
 * translation is shown in English.
 *
 * This file has no Svelte and no catalog in it, so the pure model and `gembarq-test` can use it.
 * `ui/language.svelte.ts` picks the language and makes the screens follow it.
 */

/** English texts and their translations. */
export type Catalog = Readonly<Record<string, string>>;
type Value = string | number;

/** The languages Studio has, each with its own name. */
export const STUDIO_LANGUAGES = [
  { code: "en", name: "English" },
  { code: "th", name: "ไทย" },
] as const;
export type StudioLanguage = (typeof STUDIO_LANGUAGES)[number]["code"];

let language: StudioLanguage = "en";
let catalog: Catalog = {};
let patterns: readonly Pattern[] | null = null;
let onRead = (): void => undefined;

/** The language that is shown now. */
export function studioLanguage(): StudioLanguage {
  onRead();
  return language;
}

/** How dates and numbers are written: as the PC does for English, or as the chosen language does. */
export function dateLocale(): string | undefined {
  return studioLanguage() === "en" ? undefined : language;
}

/** Shows another language. `texts` is its catalog, empty for English. */
export function setStudioLanguage(code: StudioLanguage, texts: Catalog): void {
  language = code;
  catalog = texts;
  patterns = null;
}

/** Calls `fn` whenever a text is read, so that a screen can find out what it depends on. */
export function onTextRead(fn: () => void): void {
  onRead = fn;
}

function filled(text: string, values: readonly Value[]): string {
  if (values.length === 0) return text;
  return text
    .split(/(\{\d+\})/)
    .map((piece, i, all) => (i % 2 === 1 ? valueOf(piece, values) : before(piece, all[i + 1], values)))
    .join("");
}

/** What goes in the place of `{1}`. */
function valueOf(slot: string, values: readonly Value[]): string {
  return String(values[Number(slot.slice(1, -1)) - 1] ?? slot);
}

/** A letter of a script that is written without spaces: Thai, Lao, Burmese, Khmer, kana and Han. */
const UNSPACED = "[\u0e01-\u0eff\u1000-\u109f\u1780-\u17ff\u3040-\u30ff\u4e00-\u9fff]";
const ENDS_UNSPACED = new RegExp(`${UNSPACED} $`);
const STARTS_UNSPACED = new RegExp(`^${UNSPACED}`);

/**
 * The words in front of a value. A translation has a space there for values such as `Login`; it
 * goes between two letters of a script without spaces (`say.rs` does the same).
 */
function before(piece: string, slot: string | undefined, values: readonly Value[]): string {
  return slot && ENDS_UNSPACED.test(piece) && STARTS_UNSPACED.test(valueOf(slot, values)) ? piece.slice(0, -1) : piece;
}

/** `text` in the language of Studio, with its values filled in. */
export function tr(text: string, ...values: readonly Value[]): string {
  onRead();
  return filled(Object.hasOwn(catalog, text) ? catalog[text]! : text, values);
}

/** {@link tr} for the words of the descriptors, whose one value is `{name}`. */
export function trNamed(text: string, name: string): string {
  return filled(tr(text).replace("{name}", "{1}"), [name]);
}

/** A piece of a text: the words around the values, or one of the values. */
export interface TextPart {
  readonly text: string;
  readonly value: boolean;
}

/**
 * {@link tr} in pieces, for a screen that makes some of the values stand out: the `out` ones are
 * `{1}`, `{2}`, …, and the `plain` ones, which read as part of the sentence, come after them.
 */
export function trParts(text: string, out: readonly Value[], plain: readonly Value[] = []): TextPart[] {
  const values = [...out, ...plain];
  const parts: TextPart[] = [];
  const pieces = tr(text).split(/(\{\d+\})/);
  for (const [i, piece] of pieces.entries()) {
    const slot = i % 2 === 1;
    const value = slot && Number(piece.slice(1, -1)) <= out.length;
    const text = slot ? valueOf(piece, values) : before(piece, pieces[i + 1], values);
    const last = parts.at(-1);
    if (last && !last.value && !value) parts[parts.length - 1] = { text: last.text + text, value };
    else if (text !== "") parts.push({ text, value });
  }
  return parts;
}

/**
 * An English text with its values, for somebody else to translate with {@link message}: the
 * preview runs in a page of its own and does not know the language.
 */
export function said(text: string, ...values: readonly Value[]): string {
  return filled(text, values);
}

/** The texts of all tables, for the test that checks the catalogs. */
export const tableTexts = new Set<string>();

/** Words that code translates with `tr(word)`: tells the test about them. */
export function listTexts<T extends readonly string[]>(words: T): T {
  for (const w of words) tableTexts.add(w);
  return words;
}

/**
 * A table of texts that follows the language: reading one of `fields` anywhere in `table` gives
 * the translation. With `"all"`, every text in it does.
 */
export function texts<T extends object>(fields: readonly string[] | "all", table: T): T {
  for (const [key, value] of Object.entries(table)) {
    if (typeof value === "string") {
      if (fields !== "all" && !fields.includes(key)) continue;
      tableTexts.add(value);
      Object.defineProperty(table, key, { enumerable: true, configurable: true, get: () => tr(value) });
    } else if (Array.isArray(value) && fields !== "all" && fields.includes(key)) {
      texts("all", value as object);
    } else if (typeof value === "object" && value !== null) {
      texts(fields, value as object);
    }
  }
  return table;
}

interface Pattern {
  readonly key: string;
  readonly re: RegExp;
  /** Letters that are not a value; the text that says the most is tried first. */
  readonly weight: number;
}
/** With fewer letters of its own, a text such as "{1} and {2}" fits half of any sentence. */
const LEAST_WEIGHT = 5;

/** The texts with values in them, as patterns. */
function patternsOf(texts: Catalog): Pattern[] {
  return Object.keys(texts)
    .filter((k) => k.includes("{1}"))
    .map((key) => ({
      key,
      re: new RegExp(`^${key.replace(/\{\d+\}|[.*+?^$()|{}[\]\\]/g, (c) => (c.length > 1 ? "([\\s\\S]*?)" : `\\${c}`))}$`),
      weight: key.replace(/\{\d+\}|[^\p{L}]/gu, "").length,
    }))
    .filter((p) => p.weight >= LEAST_WEIGHT)
    .sort((a, b) => b.weight - a.weight);
}

/** A value of a message: a few of them are words too, such as "a record" or "'Int' (a whole number)". */
function valueText(value: string, quoted: boolean): string {
  if (quoted || !value.includes(" ")) return value;
  if (Object.hasOwn(catalog, value)) return catalog[value]!;
  const type = /^('[^']+') \((.+)\)$/.exec(value);
  return type && Object.hasOwn(catalog, type[2]!) ? `${type[1]} (${catalog[type[2]!]!})` : value;
}

/**
 * A finished English sentence of the compiler, the desktop shell or the preview, in the language
 * of Studio. What it does not know stays as it is.
 */
export function message(text: string): string {
  onRead();
  if (language === "en" || text === "") return text;
  if (Object.hasOwn(catalog, text)) return catalog[text]!;
  patterns ??= patternsOf(catalog);
  for (const { key, re } of patterns) {
    const m = re.exec(text);
    if (!m) continue;
    // The numbers in a key may stand in any order. A name in quotes is never a word of Studio's.
    const values: string[] = [];
    [...key.matchAll(/(["'`“]?)\{(\d+)\}/g)].forEach((x, i) => (values[Number(x[2]) - 1] = valueText(m[i + 1]!, x[1] !== "")));
    return filled(catalog[key]!, values);
  }
  return text;
}

/** What an error says, in the language of Studio. */
export function errorText(e: unknown): string {
  return message(e instanceof Error ? e.message : String(e));
}
