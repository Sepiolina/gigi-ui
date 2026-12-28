/**
 * The text functions of the language (A-62): finding, checking and pulling values out of text, and
 * `has` for lists (A-82).
 */

import { readNumber, readTime } from "./csv.js";
import { patternOf, type Hit, type Pattern } from "./pattern.js";
import { deepEqual, formatValue, type RuntimeValue } from "./value.js";
import { wordFinder } from "./word-finder.js";

const EMPTY = "";

/** What a hit gives back: the text inside the only `( )`, or all of it. */
function part(p: Pattern, text: string, hit: Hit): string {
  const k = p.groups === 1 ? 2 : 0;
  return hit[k]! < 0 ? EMPTY : text.slice(hit[k]!, hit[k + 1]!);
}

/** Whether the whole text looks like `mask`: `*` is any text, `?` is one letter. */
export function looksLike(text: string, mask: string): boolean {
  const t = [...text];
  const m = [...mask];
  let i = 0;
  let k = 0;
  let star = -1;
  let from = 0;
  while (i < t.length) {
    if (m[k] === "*") {
      star = k++;
      from = i;
    } else if (k < m.length && (m[k] === "?" || m[k] === t[i])) {
      i++;
      k++;
    } else if (star >= 0) {
      // The last `*` takes one letter more.
      k = star + 1;
      i = ++from;
    } else return false;
  }
  while (m[k] === "*") k++;
  return k === m.length;
}

/** The text between two others; with an empty `after`, up to the end of the line. */
export function between(text: string, before: string, after: string): string | null {
  const at = text.indexOf(before);
  if (at < 0) return null;
  const start = at + before.length;
  if (after === EMPTY) {
    const end = text.slice(start).search(/[\r\n]/);
    return end < 0 ? text.slice(start) : text.slice(start, start + end);
  }
  const end = text.indexOf(after, start);
  return end < 0 ? null : text.slice(start, end);
}

/** The text with every part that fits the pattern replaced by `by`, as it is written. */
export function replacePattern(p: Pattern, text: string, by: string): string {
  let out = EMPTY;
  let at = 0;
  for (const hit of p.all(text)) {
    out += text.slice(at, hit[0]!) + by;
    at = hit[1]!;
  }
  return out + text.slice(at);
}

/** From this many characters on, the last answers are kept: a screen asks again on every change. */
const LARGE = 20_000;
const ANSWERS = 20;
const answers = new Map<string, { readonly text: string; readonly answer: RuntimeValue }>();

/** Runs one of the text functions; `undefined` when there is none with this name. */
export function textFunction(name: string, args: readonly RuntimeValue[]): RuntimeValue | undefined {
  const text = args[0];
  if (typeof text !== "string" || text.length < LARGE) return run(name, args);
  const key = JSON.stringify([name, ...args.slice(1)]);
  const known = answers.get(key);
  if (known?.text === text) return known.answer;
  const answer = run(name, args);
  if (answer === undefined) return undefined;
  answers.delete(key);
  if (answers.size >= ANSWERS) answers.delete(answers.keys().next().value!);
  answers.set(key, { text, answer });
  return answer;
}

function run(name: string, args: readonly RuntimeValue[]): RuntimeValue | undefined {
  const str = (i: number): string => {
    const v = args[i];
    return typeof v === "string" ? v : v === undefined || v === null ? EMPTY : formatValue(v);
  };
  const list = (i: number): string[] => {
    const v = args[i];
    return Array.isArray(v) ? v.map((x: RuntimeValue) => formatValue(x)) : [];
  };
  switch (name) {
    case "has":
      return Array.isArray(args[0]) && args[0].some((x: RuntimeValue) => deepEqual(x, args[1] ?? null));
    case "contains_any":
      return wordFinder(list(1)).any(str(0));
    case "find_words": {
      const words = list(1);
      return wordFinder(words).which(str(0)).map((i) => words[i]!);
    }
    case "like":
      return looksLike(str(0), str(1));
    case "matches":
      return patternOf(str(1))?.fits(str(0)) ?? false;
    case "find": {
      const p = patternOf(str(1));
      const hit = p?.search(str(0));
      return p && hit ? part(p, str(0), hit) : null;
    }
    case "find_all": {
      const p = patternOf(str(1));
      return p ? Array.from(p.all(str(0)), (hit) => part(p, str(0), hit)) : [];
    }
    case "find_parts": {
      const hit = patternOf(str(1))?.search(str(0));
      if (!hit) return [];
      const out: string[] = [];
      for (let k = 2; k < hit.length; k += 2) out.push(hit[k]! < 0 ? EMPTY : str(0).slice(hit[k]!, hit[k + 1]!));
      return out;
    }
    case "find_between":
      return between(str(0), str(1), str(2));
    case "replace":
      return str(1) === EMPTY ? str(0) : str(0).split(str(1)).join(str(2));
    case "replace_pattern": {
      const p = patternOf(str(1));
      return p ? replacePattern(p, str(0), str(2)) : str(0);
    }
    case "split":
      if (str(0) === EMPTY) return [];
      return str(1) === EMPTY ? [str(0)] : str(0).split(str(1));
    case "lines": {
      const out = str(0).split(/\r\n|\n|\r/);
      if (out.at(-1) === EMPTY) out.pop();
      return out;
    }
    case "join":
      return list(0).join(str(1));
    case "to_int": {
      const n = readNumber(str(0).trim(), true);
      return n !== undefined && Number.isSafeInteger(n) ? n : null;
    }
    case "to_float":
      return readNumber(str(0).trim(), true) ?? null;
    case "to_time":
      return readTime(str(0).trim()) ?? null;
    default:
      return undefined;
  }
}
