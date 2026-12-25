/** The texts of an app in other languages, as the Languages window shows them (A-68). */
import { tr } from "../i18n/index.js";
import type { EditCommand, ViewModel, WidgetView } from "@gembarq/ir-types/edit";
import { BUILTIN_DESCRIPTORS } from "@gembarq/ir-types";
import { BUILTIN_LANGUAGES, languageName, matchLanguage } from "@gembarq/runtime-core";

/** Languages to pick from. Any other one can be written in the file: `language is { … }`. */
export const LANGUAGE_CODES: readonly string[] = [
  "ar", "bn", "bg", "my", "ca", "zh-CN", "zh-TW", "hr", "cs", "da", "nl", "en", "et", "tl", "fi", "fr", "de", "el", "he", "hi", "hu", "id", "it", "ja",
  "km", "ko", "lo", "lv", "lt", "ms", "ne", "nb", "fa", "pl", "pt", "pt-BR", "ro", "ru", "sr", "si", "sk", "sl", "es", "sv", "ta", "th", "tr", "uk", "ur", "vi",
];

/** `Thai (ไทย)`: found by who reads English, and known by who speaks it. */
export function languageLabel(code: string): string {
  const own = languageName(code);
  let english = code;
  try {
    english = new Intl.DisplayNames(["en"], { type: "language" }).of(code) ?? code;
  } catch {
    // The code itself will do.
  }
  return own.toLowerCase() === english.toLowerCase() ? english : `${english} (${own})`;
}

/** Whether the buttons and messages of Gembarq itself are translated too. */
export function speaksBuiltin(code: string): boolean {
  return matchLanguage(code, BUILTIN_LANGUAGES) !== null;
}

export function mainLanguage(view: ViewModel): string {
  return (view.app?.language ?? "en").replaceAll("_", "-");
}

export interface TranslationRow {
  readonly key: string;
  readonly text: string;
  readonly translation: string;
  /** The first screen that shows it. */
  readonly station: string | null;
  /** The language is not complete without it. */
  readonly needed: boolean;
}

/** The app's texts with their translations, and the lines for texts the app does not name itself. */
export function translationRows(view: ViewModel, code: string): { readonly texts: TranslationRow[]; readonly others: TranslationRow[] } {
  const lines = view.languages?.find((l) => l.code === code)?.texts ?? [];
  const done = new Map(lines.map((t) => [t.key, t.translation]));
  const known = new Set(view.texts?.map((t) => t.key));
  return {
    texts: (view.texts ?? []).map((t) => ({ key: t.key, text: t.text, translation: done.get(t.key) ?? "", station: t.station ?? null, needed: t.needed })),
    others: lines.filter((t) => !known.has(t.key)).map((t) => ({ ...t, station: null, needed: false })),
  };
}

/** How many texts still need a translation. */
export function openTexts(view: ViewModel, code: string): number {
  return translationRows(view, code).texts.filter((r) => r.needed && r.translation === "").length;
}

/** What is wrong with a translation, or `null`: its values must be those of the text. */
export function translationTrouble(text: string, translation: string): { readonly text: string; readonly bad: boolean } | null {
  if (translation === "") return null;
  const values = (s: string): string[] => [...new Set(s.match(/\{\d+\}/g) ?? [])];
  const has = values(text);
  const used = values(translation);
  const wrong = used.find((v) => !has.includes(v));
  if (wrong) return { text: has.length === 0 ? tr("This text has no values, so {1} cannot stand here.", wrong) : tr("There is no {1} in this text. It has {2}.", wrong, has.join(", ")), bad: true };
  const missing = has.filter((v) => !used.includes(v));
  return missing.length ? { text: tr("Leaves out {1}: operators will not see that value.", missing.join(", ")), bad: false } : null;
}

export function translateCommand(language: string, key: string, translation: string): EditCommand {
  return { kind: "set_translations", language, texts: [{ key, translation: translation.trim() === "" ? null : translation.trim() }] };
}

/** The key of a word as it is typed, such as one that a server sends. */
export function wordKey(word: string): string {
  return JSON.stringify(word.trim()).slice(1, -1).replace(/[{}]/g, "$&$&");
}

export function setLanguageCommand(app: NonNullable<ViewModel["app"]>, code: string): EditCommand {
  return { kind: "set_prop", node: app.node, prop: "language", exprSrc: JSON.stringify(code) };
}

/** What to search for to find the texts of a piece, or `null` when operators read nothing on it. */
export function searchOf(w: WidgetView): string | null {
  const props = BUILTIN_DESCRIPTORS.widgets[w.kind]?.props ?? {};
  for (const p of w.props) {
    if (!props[p.name]?.shown) continue;
    const quoted = /"((?:[^"\\]|\\.)*)"/.exec(p.exprSrc)?.[1];
    const parts = (quoted ?? "").split(/\{[^{}]*\}/).map((s) => s.trim());
    const longest = parts.sort((a, b) => b.length - a.length)[0];
    if (longest) return longest.replace(/\\(.)/g, "$1");
  }
  return null;
}
