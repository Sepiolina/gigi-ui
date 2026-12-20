import type { TextEdit } from "@gembarq/ir-types/edit";

/**
 * Text-edit helpers for the {@link DocumentStore}. A list of edits always refers to the text
 * *before* any of them is applied and its ranges never overlap (the engine's and CodeMirror's
 * `ChangeSpec` convention). Offsets are UTF-16 code units.
 */

/** Sorts edits by position (stable for inserts at the same offset). */
export function sortEdits(edits: readonly TextEdit[]): TextEdit[] {
  return edits.map((e, i) => ({ e, i })).sort((a, b) => a.e.from - b.e.from || a.i - b.i).map((x) => x.e);
}

/** Applies `edits` to `text`. Throws on out-of-range or overlapping edits. */
export function applyEdits(text: string, edits: readonly TextEdit[]): string {
  const sorted = sortEdits(edits);
  let out = "";
  let pos = 0;
  for (const e of sorted) {
    if (e.from < pos || e.to < e.from || e.to > text.length) {
      throw new RangeError(`invalid edit ${e.from}..${e.to} (text length ${text.length})`);
    }
    out += text.slice(pos, e.from) + e.insert;
    pos = e.to;
  }
  return out + text.slice(pos);
}

/** The edits that undo `edits` (expressed against the text after `edits`). */
export function invertEdits(before: string, edits: readonly TextEdit[]): TextEdit[] {
  const inverse: TextEdit[] = [];
  let delta = 0;
  for (const e of sortEdits(edits)) {
    const from = e.from + delta;
    inverse.push({ from, to: from + e.insert.length, insert: before.slice(e.from, e.to) });
    delta += e.insert.length - (e.to - e.from);
  }
  return inverse;
}

/**
 * One minimal edit turning `a` into `b` (common prefix and suffix trimmed), or none if equal.
 * Used for undo/redo, external reloads and resyncs, so each of them is a single transaction.
 */
export function diffText(a: string, b: string): TextEdit[] {
  if (a === b) return [];
  let start = 0;
  const max = Math.min(a.length, b.length);
  while (start < max && a.charCodeAt(start) === b.charCodeAt(start)) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a.charCodeAt(endA - 1) === b.charCodeAt(endB - 1)) {
    endA--;
    endB--;
  }
  // Never split a surrogate pair.
  if (start > 0 && isHighSurrogate(a.charCodeAt(start - 1))) start--;
  if (endA < a.length && isLowSurrogate(a.charCodeAt(endA)) && endB < b.length) {
    endA++;
    endB++;
  }
  return [{ from: start, to: endA, insert: b.slice(start, endB) }];
}

function isHighSurrogate(c: number): boolean {
  return c >= 0xd800 && c <= 0xdbff;
}

function isLowSurrogate(c: number): boolean {
  return c >= 0xdc00 && c <= 0xdfff;
}

/**
 * Maps an offset in the text before `edits` to the text after them. `assoc < 0` keeps a
 * position at an insertion point before the inserted text, `assoc > 0` moves it after.
 * A position inside a replaced range moves to the start (`assoc < 0`) or end of the insert.
 */
export function mapPos(pos: number, edits: readonly TextEdit[], assoc: -1 | 1 = 1): number {
  let delta = 0;
  for (const e of sortEdits(edits)) {
    if (pos < e.from || (pos === e.from && e.to === e.from && assoc < 0)) break;
    if (pos < e.to || (pos === e.to && e.from === e.to)) {
      return e.from + delta + (assoc < 0 ? 0 : e.insert.length);
    }
    if (pos === e.to && assoc < 0 && e.from !== e.to) {
      return e.from + delta + e.insert.length;
    }
    delta += e.insert.length - (e.to - e.from);
  }
  return pos + delta;
}

/**
 * Rebases `edits` (made against base text T) over `over` (also made against T), so that they
 * apply after `over`. `side` decides the order of concurrent inserts at the same offset:
 * `"after"` puts these inserts after `over`'s, `"before"` before them. Replaced ranges never
 * grow to swallow text that `over` inserted at their boundaries; a range that intersects one of
 * `over`'s changes is clamped around it.
 */
export function mapEdits(
  edits: readonly TextEdit[],
  over: readonly TextEdit[],
  side: "before" | "after" = "after",
): TextEdit[] {
  const out: TextEdit[] = [];
  for (const e of sortEdits(edits)) {
    if (e.from === e.to) {
      const at = mapPos(e.from, over, side === "before" ? -1 : 1);
      out.push({ from: at, to: at, insert: e.insert });
      continue;
    }
    const from = mapPos(e.from, over, 1);
    const to = Math.max(from, mapPos(e.to, over, -1));
    out.push({ from, to, insert: e.insert });
  }
  // Clamping can make neighbours overlap; trim later ranges.
  for (let i = 1; i < out.length; i++) {
    const prev = out[i - 1]!;
    const cur = out[i]!;
    if (cur.from < prev.to) out[i] = { ...cur, from: prev.to, to: Math.max(prev.to, cur.to) };
  }
  return out;
}
