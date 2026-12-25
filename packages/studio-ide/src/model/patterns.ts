/**
 * Text patterns in Studio (A-62): ready-made ones, making one from examples, trying one on a
 * text, and the way a pattern is written in an app file. The matcher is the one the running app
 * uses, so what fits here fits there. Pure: no DOM.
 */
import { texts, tr } from "../i18n/index.js";
import { patternOf, patternProblem } from "@gembarq/runtime-core";

export { patternProblem };

/**
 * Turns a `pattern:` source (a plain string literal) into the pattern text the runtime uses,
 * or `null` if the source is not a plain literal.
 */
export function patternFromSource(src: string | null): string | null {
  if (!src) return null;
  const m = /^"((?:[^"\\]|\\.)*)"$/.exec(src.trim());
  if (!m) return null;
  let out = "";
  const body = m[1]!;
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    const n = body[i + 1];
    if (c === "\\" && n !== undefined) {
      out += n === "n" ? "\n" : n === "t" ? "\t" : n === "r" ? "\r" : n;
      i++;
    } else if ((c === "{" || c === "}") && n === c) {
      out += c;
      i++;
    } else if (c === "{" || c === "}") {
      return null; // interpolation: not a plain pattern
    } else {
      out += c;
    }
  }
  return out;
}

const ESCAPES: Readonly<Record<string, string>> = { "\\": "\\\\", '"': '\\"', "{": "{{", "}": "}}", "\n": "\\n", "\r": "\\r", "\t": "\\t" };

/** A pattern as it stands in an app file, where a brace is written twice and so is a backslash. */
export function patternSource(pattern: string): string {
  return `"${pattern.replace(/[\\"{}\n\r\t]/g, (c) => ESCAPES[c]!)}"`;
}

/** Whether `value` matches the whole `pattern:` source; `null` if the pattern can't be read. */
export function testPattern(src: string | null, value: string): boolean | null {
  const pattern = patternFromSource(src);
  return pattern === null ? null : (patternOf(pattern)?.fits(value) ?? null);
}

export interface PatternPreset {
  readonly label: string;
  readonly pattern: string;
  /** The same as `.gembarq` source. */
  readonly src: string;
}

const preset = (label: string, pattern: string): PatternPreset => ({ label, pattern, src: patternSource(pattern) });

/** Ready-made patterns for a whole value (A-31). */
export const PATTERN_PRESETS: readonly PatternPreset[] = texts(["label"], [
  preset("Digits only", "[0-9]+"),
  preset("Exactly 4 digits", "[0-9]{4}"),
  preset("Exactly 6 digits", "[0-9]{6}"),
  preset("Exactly 8 digits", "[0-9]{8}"),
  preset("Letters and digits", "[A-Za-z0-9]+"),
  preset("Code like AB-1234", "[A-Z]{2}-[0-9]{4}"),
  preset("Serial like SN-123456", "SN-[0-9]{6}"),
]);

/** Ready-made patterns for a part of a longer text. */
export const PART_PRESETS: readonly PatternPreset[] = texts(["label"], [
  preset("A whole number", "[0-9]+"),
  preset("A number like 12.5 or -3", "-?[0-9]+(?:\\.[0-9]+)?"),
  preset("The number after Torque =", "Torque = ([0-9.]+)"),
  preset("A serial like SN-123456", "\\bSN-[0-9]+\\b"),
  preset("A date like 2026-12-01", "[0-9]{4}-[0-9]{2}-[0-9]{2}"),
  preset("A time like 08:15:00", "[0-9]{2}:[0-9]{2}:[0-9]{2}"),
  preset("A line with FAIL in it", "^.*\\bFAIL\\b.*$"),
  preset("A name and its value (Name = value)", "(\\w+) *= *(.+)"),
]);

/** Pieces to build a pattern from, with what each one means. `…` is where the cursor goes. */
export const PATTERN_PIECES: readonly { readonly put: string; readonly label: string; readonly help: string }[] = texts(["label", "help"], [
  { put: "[0-9]", label: "a digit", help: "One digit, 0 to 9" },
  { put: "[A-Z]", label: "a capital", help: "One capital letter, A to Z" },
  { put: "[A-Za-z0-9]", label: "a letter or digit", help: "One letter or digit" },
  { put: ".", label: "anything", help: "One letter, digit or sign of any kind" },
  { put: "+", label: "one or more", help: "Repeats what stands before it, at least once" },
  { put: "{…}", label: "this many", help: "Repeats what stands before it: {6} is six times, {2,5} is two to five times" },
  { put: "?", label: "maybe", help: "What stands before it may be missing" },
  { put: "|", label: "or", help: "Either what is left of it or what is right of it" },
  { put: "(…)", label: "give me this part", help: "Only what is inside comes back" },
  { put: "\\b", label: "edge of a word", help: "Keeps E-1 from being found inside E-17" },
  { put: "^", label: "line start", help: "The start of a line" },
  { put: "$", label: "line end", help: "The end of a line" },
]);

/** What a pattern does with a text: `whole` checks it, `parts` looks for pieces in it. */
export type PatternUse = "whole" | "parts";

/** Why a pattern does not work for this use, or `null`. The compiler says the same (E2043). */
export function patternTrouble(pattern: string, use: PatternUse): string | null {
  if (pattern === "") return null;
  const wrong = patternProblem(pattern);
  if (wrong) return wrong;
  if (use === "parts" && patternOf(pattern)!.fits("")) return tr("This fits an empty text, so it would find nothing everywhere. Use + instead of *.");
  return null;
}

/** A piece of the tried text. */
export interface TriedPiece {
  readonly text: string;
  /** Which hit it belongs to, or `null` for the text between. */
  readonly hit: number | null;
}

/** What was found in the tried text. */
export interface Tried {
  readonly pieces: readonly TriedPiece[];
  /** Per hit, what comes back: the whole of it, or what its `( )` hold. */
  readonly hits: readonly (readonly string[])[];
  /** There were more than are shown. */
  readonly more: boolean;
}

const MOST_HITS = 200;

/** Looks for the pattern in a text. */
export function tryParts(pattern: string, text: string): Tried {
  const pieces: TriedPiece[] = [];
  const hits: string[][] = [];
  let at = 0;
  let more = false;
  for (const h of patternOf(pattern)?.all(text) ?? []) {
    if (hits.length === MOST_HITS) {
      more = true;
      break;
    }
    if (h[0]! > at) pieces.push({ text: text.slice(at, h[0]!), hit: null });
    pieces.push({ text: text.slice(h[0]!, h[1]!), hit: hits.length });
    const own: string[] = [];
    for (let k = h.length > 2 ? 2 : 0; k < h.length; k += 2) own.push(h[k]! < 0 ? "" : text.slice(h[k]!, h[k + 1]!));
    hits.push(own);
    at = h[1]!;
  }
  if (at < text.length) pieces.push({ text: text.slice(at), hit: null });
  return { pieces, hits, more };
}

/** Each line of the tried text as one value, and whether it fits. */
export function tryWhole(pattern: string, text: string): readonly { readonly value: string; readonly fits: boolean }[] {
  const p = patternOf(pattern);
  return text.split(/\r\n|\n|\r/).filter((l) => l !== "").slice(0, MOST_HITS).map((value) => ({ value, fits: p?.fits(value) ?? false }));
}

/** Letters, digits, spaces or a sign, as they follow each other in an example. */
const RUNS = /[0-9]+|[A-Za-z]+|\s+|[^A-Za-z0-9\s]/gu;

const quoted = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** `{6}`, `{2,5}` or nothing for once. */
function times(runs: readonly string[]): string {
  const n = runs.map((r) => r.length);
  const [min, max] = [Math.min(...n), Math.max(...n)];
  return min === max ? (min === 1 ? "" : `{${min}}`) : `{${min},${max}}`;
}

/**
 * A pattern that fits all of these examples: digits may change, letters that are the same in every
 * example stay. `null` when the examples are not built the same way.
 */
export function patternFromExamples(examples: readonly string[]): string | null {
  const all = examples.map((e) => e.match(RUNS) ?? []);
  const first = all[0];
  if (!first || first.length === 0 || all.some((r) => r.length !== first.length)) return null;
  let out = "";
  for (let i = 0; i < first.length; i++) {
    const runs = all.map((r) => r[i]!);
    if (runs.every((r) => /^[0-9]+$/.test(r))) out += `[0-9]${times(runs)}`;
    else if (runs.every((r) => r === runs[0])) out += quoted(runs[0]!);
    else if (runs.every((r) => /^[A-Za-z]+$/.test(r))) out += `${runs.every((r) => /^[A-Z]+$/.test(r)) ? "[A-Z]" : runs.every((r) => /^[a-z]+$/.test(r)) ? "[a-z]" : "[A-Za-z]"}${times(runs)}`;
    else if (runs.every((r) => /^\s+$/.test(r))) out += " +";
    else return null;
  }
  return out;
}
