/**
 * Text patterns (A-62): the regular expressions that `matches`, `find` and `TextInput.pattern` use.
 *
 * A browser's own `RegExp` can take minutes on an unlucky text, and the whole screen stands still
 * meanwhile. This matcher follows every way through the pattern at the same time instead, so its
 * time grows with the length of the text and nothing else. It finds what `RegExp` with the flags
 * `um` finds, for the patterns the compiler accepts (`validate_pattern` in `gembarq-sema`).
 */

/** Sorted, separate ranges of character codes: `[from, to, from, to, …]`. */
type Ranges = readonly number[];

type Node =
  | { readonly t: "set"; readonly set: Ranges }
  | { readonly t: "seq"; readonly items: readonly Node[] }
  | { readonly t: "alt"; readonly items: readonly Node[] }
  | { readonly t: "group"; readonly n: number; readonly of: Node }
  | { readonly t: "at"; readonly what: typeof LINE_START | typeof LINE_END | typeof WORD_EDGE }
  | { readonly t: "repeat"; readonly of: Node; readonly min: number; readonly max: number; readonly lazy: boolean };

const LAST = 0x10ffff;
const DIGIT: Ranges = [48, 57];
const WORD: Ranges = [48, 57, 65, 90, 95, 95, 97, 122];
const SPACE: Ranges = [9, 13, 32, 32, 160, 160, 0x1680, 0x1680, 0x2000, 0x200a, 0x2028, 0x2029, 0x202f, 0x202f, 0x205f, 0x205f, 0x3000, 0x3000, 0xfeff, 0xfeff];
const BREAKS: Ranges = [10, 10, 13, 13, 0x2028, 0x2029];

/** Most steps a pattern may be written out to; the compiler refuses larger ones long before. */
const MOST_STEPS = 60_000;

function union(ranges: Ranges): Ranges {
  const pairs: [number, number][] = [];
  for (let i = 0; i < ranges.length; i += 2) pairs.push([ranges[i]!, ranges[i + 1]!]);
  pairs.sort((a, b) => a[0] - b[0]);
  const out: number[] = [];
  for (const [from, to] of pairs) {
    const end = out.at(-1);
    if (end !== undefined && from <= end + 1) out[out.length - 1] = Math.max(end, to);
    else out.push(from, to);
  }
  return out;
}

function without(ranges: Ranges): Ranges {
  const out: number[] = [];
  let from = 0;
  for (let i = 0; i < ranges.length; i += 2) {
    if (ranges[i]! > from) out.push(from, ranges[i]! - 1);
    from = ranges[i + 1]! + 1;
  }
  if (from <= LAST) out.push(from, LAST);
  return out;
}

function inRanges(set: Ranges, c: number): boolean {
  for (let i = 0; i < set.length; i += 2) if (c <= set[i + 1]!) return c >= set[i]!;
  return false;
}

class Parser {
  private at = 0;
  groups = 0;
  private readonly src: readonly string[];

  constructor(src: string) {
    this.src = [...src];
  }

  parse(): Node {
    const n = this.either();
    if (this.at < this.src.length) throw new Error("unexpected ')'");
    return n;
  }

  private peek(): string | undefined {
    return this.src[this.at];
  }

  private take(c: string): boolean {
    if (this.src[this.at] !== c) return false;
    this.at++;
    return true;
  }

  private either(): Node {
    const items = [this.sequence()];
    while (this.take("|")) items.push(this.sequence());
    return items.length === 1 ? items[0]! : { t: "alt", items };
  }

  private sequence(): Node {
    const items: Node[] = [];
    for (let c = this.peek(); c !== undefined && c !== "|" && c !== ")"; c = this.peek()) items.push(this.repeated(this.atom()));
    return items.length === 1 ? items[0]! : { t: "seq", items };
  }

  private atom(): Node {
    const c = this.src[this.at++]!;
    switch (c) {
      case "^":
        return { t: "at", what: LINE_START };
      case "$":
        return { t: "at", what: LINE_END };
      case ".":
        return { t: "set", set: without(BREAKS) };
      case "(": {
        let n = 0;
        if (this.take("?")) {
          if (!this.take(":")) throw new Error("only plain '( )' and '(?: )' groups are supported");
        } else n = ++this.groups;
        const of = this.either();
        if (!this.take(")")) throw new Error("missing ')'");
        return n > 0 ? { t: "group", n, of } : of;
      }
      case "[":
        return { t: "set", set: this.klass() };
      case "\\": {
        if (this.take("b")) return { t: "at", what: WORD_EDGE };
        return { t: "set", set: this.escape() };
      }
      case "*":
      case "+":
      case "?":
      case "{":
      case "}":
      case "]":
        throw new Error(`'${c}' has nothing before it to repeat; write '\\${c}' for the character itself`);
      default: {
        const p = c.codePointAt(0)!;
        return { t: "set", set: [p, p] };
      }
    }
  }

  /** What stands after a backslash. */
  private escape(): Ranges {
    const c = this.src[this.at++];
    switch (c) {
      case undefined:
        throw new Error("the pattern ends in '\\'");
      case "d":
        return DIGIT;
      case "D":
        return without(DIGIT);
      case "w":
        return WORD;
      case "W":
        return without(WORD);
      case "s":
        return SPACE;
      case "S":
        return without(SPACE);
      case "t":
        return [9, 9];
      case "n":
        return [10, 10];
      case "r":
        return [13, 13];
      default: {
        if (/[A-Za-z0-9]/.test(c)) throw new Error(`'\\${c}' is not supported`);
        const p = c.codePointAt(0)!;
        return [p, p];
      }
    }
  }

  private klass(): Ranges {
    const not = this.take("^");
    const out: number[] = [];
    for (;;) {
      const c = this.src[this.at++];
      if (c === undefined) throw new Error("missing ']'");
      if (c === "]") break;
      const p = c.codePointAt(0)!;
      const from = c === "\\" ? this.escape() : [p, p];
      if (this.peek() === "-" && this.src[this.at + 1] !== undefined && this.src[this.at + 1] !== "]") {
        this.at++;
        const e = this.src[this.at++]!;
        const q = e.codePointAt(0)!;
        const to = e === "\\" ? this.escape() : [q, q];
        if (from.length !== 2 || from[0] !== from[1] || to.length !== 2 || to[0] !== to[1] || to[0]! < from[0]!) throw new Error("this range of characters is the wrong way round");
        out.push(from[0]!, to[0]!);
      } else out.push(...from);
    }
    const set = union(out);
    return not ? without(set) : set;
  }

  private repeated(of: Node): Node {
    const c = this.peek();
    let min = 0;
    let max = Infinity;
    if (c === "*" || c === "+" || c === "?") {
      this.at++;
      if (c === "+") min = 1;
      if (c === "?") max = 1;
    } else if (c === "{") {
      const end = this.src.indexOf("}", this.at);
      const m = /^(\d{1,4})(,(\d{1,4})?)?$/.exec(this.src.slice(this.at + 1, end < 0 ? undefined : end).join(""));
      if (end < 0 || !m) throw new Error("write a number of times as {3}, {2,} or {2,5}");
      min = Number(m[1]);
      max = m[2] === undefined ? min : m[3] === undefined ? Infinity : Number(m[3]);
      if (max < min) throw new Error("the numbers of '{ }' are the wrong way round");
      this.at = end + 1;
    } else return of;
    if (of.t === "at") throw new Error("'^', '$' and '\\b' cannot be repeated");
    return { t: "repeat", of, min, max, lazy: this.take("?") };
  }
}

// One step of the program. Numbers below 16 are what `at` checks.
const LINE_START = 1;
const LINE_END = 2;
const WORD_EDGE = 3;
const CHAR = 16;
const MATCH = 17;
const JUMP = 18;
const SPLIT = 19;
const SAVE = 20;
const FORGET = 21;

/** The pattern as numbered steps: `op[i]` with its operands `a[i]` and `b[i]`. */
interface Program {
  readonly op: readonly number[];
  readonly a: readonly number[];
  readonly b: readonly number[];
  /** Per set: what each character below 256 answers, and the ranges for the others. */
  readonly low: readonly Uint8Array[];
  readonly sets: readonly Ranges[];
  readonly groups: number;
}

/** Numbers of the groups in a part of the pattern, in order. */
function groupsOf(n: Node): number[] {
  switch (n.t) {
    case "group":
      return [n.n, ...groupsOf(n.of)];
    case "repeat":
      return groupsOf(n.of);
    case "seq":
    case "alt":
      return n.items.flatMap(groupsOf);
    default:
      return [];
  }
}

function program(root: Node, groups: number): Program {
  const op: number[] = [];
  const a: number[] = [];
  const b: number[] = [];
  const sets: Ranges[] = [];
  const known = new Map<string, number>();
  const put = (o: number, x = 0, y = 0): number => {
    if (op.length >= MOST_STEPS) throw new Error("the pattern is too large");
    a.push(x);
    b.push(y);
    return op.push(o) - 1;
  };
  /** One turn of a repeat. What its groups held in the turn before no longer counts. */
  const turn = (of: Node): void => {
    const inside = groupsOf(of);
    if (inside.length > 0) put(FORGET, inside[0]! * 2, inside.at(-1)! * 2 + 1);
    emit(of);
  };
  const emit = (n: Node): void => {
    switch (n.t) {
      case "set": {
        const key = n.set.join();
        let i = known.get(key);
        if (i === undefined) known.set(key, (i = sets.push(n.set) - 1));
        put(CHAR, i);
        return;
      }
      case "at":
        put(n.what);
        return;
      case "seq":
        n.items.forEach(emit);
        return;
      case "group":
        put(SAVE, n.n * 2);
        emit(n.of);
        put(SAVE, n.n * 2 + 1);
        return;
      case "alt": {
        const ends: number[] = [];
        n.items.forEach((item, i) => {
          if (i === n.items.length - 1) return emit(item);
          const s = put(SPLIT);
          a[s] = s + 1;
          emit(item);
          ends.push(put(JUMP));
          b[s] = op.length;
        });
        for (const e of ends) a[e] = op.length;
        return;
      }
      case "repeat": {
        // `a` of a split is tried first: go on repeating, or for `*?` stop.
        const choose = (s: number, more: number, done: number): void => {
          a[s] = n.lazy ? done : more;
          b[s] = n.lazy ? more : done;
        };
        for (let i = 0; i < n.min; i++) turn(n.of);
        if (n.max === Infinity) {
          const s = put(SPLIT);
          turn(n.of);
          put(JUMP, s);
          choose(s, s + 1, op.length);
          return;
        }
        const splits: number[] = [];
        for (let i = n.min; i < n.max; i++) {
          splits.push(put(SPLIT));
          turn(n.of);
        }
        for (const s of splits) choose(s, s + 1, op.length);
      }
    }
  };
  put(SAVE, 0);
  emit(root);
  put(SAVE, 1);
  put(MATCH);
  const low = sets.map((set) => Uint8Array.from({ length: 256 }, (_, c) => (inRanges(set, c) ? 1 : 0)));
  return { op, a, b, low, sets, groups };
}

const isBreak = (c: number): boolean => c === 10 || c === 13 || c === 0x2028 || c === 0x2029;
const isWord = (c: number): boolean => (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || c === 95 || (c >= 97 && c <= 122);

/** Where a pattern fits: `[start, end]` and then the same for each `( )`, `-1` for one that took no part. */
export type Hit = readonly number[];

/** A pattern that is ready to use. */
export class Pattern {
  private readonly p: Program;
  /** Characters a hit can start with: one byte for each below 256, or `null` when any can. */
  private readonly first: Uint8Array | null;
  /** Text that every hit starts with; `indexOf` finds the next one far quicker. */
  private readonly head: string;
  // Working memory, kept between searches.
  private list: Threads;
  private next: Threads;
  private readonly stack: number[] = [];

  /** Throws when the pattern is not valid. */
  constructor(readonly source: string) {
    const parser = new Parser(source);
    const root = parser.parse();
    this.p = program(root, parser.groups);
    this.list = new Threads(this.p.op.length, (this.p.groups + 1) * 2);
    this.next = new Threads(this.p.op.length, (this.p.groups + 1) * 2);
    this.first = this.starts();
    this.head = this.opening();
  }

  /** Number of `( )` in the pattern. */
  get groups(): number {
    return this.p.groups;
  }

  /** Whether the whole text fits. `^` and `$` are then the ends of the text. */
  fits(text: string): boolean {
    return this.run(text, 0, true) !== null;
  }

  /** The first place at or after `from` that fits. `^` and `$` are the ends of a line. */
  search(text: string, from = 0): Hit | null {
    return this.run(text, from, false);
  }

  /** Every place that fits, one after the other. */
  *all(text: string): Generator<Hit> {
    let at = 0;
    while (at <= text.length) {
      const hit = this.search(text, at);
      if (!hit) return;
      yield hit;
      at = hit[1]! > hit[0]! ? hit[1]! : hit[1]! + (text.codePointAt(hit[1]!)! > 0xffff ? 2 : 1);
    }
  }

  private starts(): Uint8Array | null {
    const out = new Uint8Array(256);
    const seen = new Set<number>();
    const todo = [0];
    const { op, a, b, low } = this.p;
    while (todo.length > 0) {
      const i = todo.pop()!;
      if (seen.has(i)) continue;
      seen.add(i);
      const o = op[i]!;
      if (o === MATCH) return null;
      if (o === CHAR) low[a[i]!]!.forEach((yes, c) => yes && (out[c] = 1));
      else if (o === JUMP) todo.push(a[i]!);
      else if (o === SPLIT) todo.push(a[i]!, b[i]!);
      else todo.push(i + 1);
    }
    return out.every((x) => x === 1) ? null : out;
  }

  private opening(): string {
    let out = "";
    const { op, a, sets } = this.p;
    for (let i = 0; op[i] === SAVE || op[i] === CHAR; i++) {
      if (op[i] === SAVE) continue;
      const s = sets[a[i]!]!;
      if (s.length !== 2 || s[0] !== s[1]) break;
      out += String.fromCodePoint(s[0]!);
    }
    return out;
  }

  /** The next place a hit can start, or `-1`. */
  private skip(text: string, at: number): number {
    if (this.head !== "") return text.indexOf(this.head, at);
    const first = this.first;
    if (!first) return at;
    for (let i = at; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (c > 255 || first[c] === 1) return i;
    }
    return -1;
  }

  private run(text: string, from: number, whole: boolean): Hit | null {
    const { op, a, low, sets } = this.p;
    let list = this.list;
    let next = this.next;
    list.clear();
    next.clear();
    let best: number[] | null = null;
    let at = from;
    for (;;) {
      if (list.size === 0) {
        if (best || (whole && at > from)) break;
        if (!whole) {
          const to = this.skip(text, at);
          if (to < 0) break;
          // What was tried here says nothing about the new place.
          if (to > at) list.clear();
          at = to;
        }
      }
      // A hit that starts later only counts when none has started earlier.
      if (!best && (!whole || at === from)) this.follow(list, 0, null, 0, text, at, whole);
      if (list.size === 0 && at >= text.length) break;
      const c = at < text.length ? text.codePointAt(at)! : -1;
      const step = c > 0xffff ? 2 : 1;
      for (let i = 0; i < list.size; i++) {
        const pc = list.pc[i]!;
        if (op[pc] === MATCH) {
          if (whole && at < text.length) continue;
          best = list.saved(i);
          // The others are worth less than this one.
          break;
        }
        if (c >= 0 && (c < 256 ? low[a[pc]!]![c] === 1 : inRanges(sets[a[pc]!]!, c))) this.follow(next, pc + 1, list, i, text, at + step, whole);
      }
      [list, next] = [next, list];
      next.clear();
      if (c < 0) break;
      at += step;
    }
    return best;
  }

  /** Adds a step to the list, and everything that can be reached from it without a character. */
  private follow(to: Threads, pc: number, from: Threads | null, thread: number, text: string, at: number, whole: boolean): void {
    const { op, a, b } = this.p;
    const { stack } = this;
    const slots = to.now;
    if (from) for (let k = 0; k < to.width; k++) slots[k] = from.slots[thread * from.width + k]!;
    else slots.fill(-1);
    stack.length = 0;
    stack.push(pc);
    while (stack.length > 0) {
      let i = stack.pop()!;
      if (i < 0) {
        // Puts back what a group had before this branch.
        slots[-i - 1] = stack.pop()!;
        continue;
      }
      for (;;) {
        if (to.has(i)) break;
        to.mark(i);
        const o = op[i]!;
        if (o === CHAR || o === MATCH) {
          to.add(i);
          break;
        }
        if (o === JUMP) i = a[i]!;
        else if (o === SPLIT) {
          stack.push(b[i]!);
          i = a[i]!;
        } else if (o === SAVE) {
          const k = a[i]!;
          stack.push(slots[k]!, -k - 1);
          slots[k] = at;
          i++;
        } else if (o === FORGET) {
          for (let k = a[i]!; k <= b[i]!; k++) {
            stack.push(slots[k]!, -k - 1);
            slots[k] = -1;
          }
          i++;
        } else {
          const before = at > 0 ? text.charCodeAt(at - 1) : -1;
          const after = at < text.length ? text.charCodeAt(at) : -1;
          const ok =
            o === LINE_START ? before < 0 || (!whole && isBreak(before)) : o === LINE_END ? after < 0 || (!whole && isBreak(after)) : isWord(before) !== isWord(after);
          if (!ok) break;
          i++;
        }
      }
    }
  }
}

/** The ways through the pattern that are still open, the best first. */
class Threads {
  size = 0;
  readonly pc: Int32Array;
  readonly slots: Int32Array;
  /** Group places of the way that is being followed. */
  readonly now: Int32Array;
  private readonly seen: Int32Array;
  private turn = 1;

  constructor(steps: number, readonly width: number) {
    this.pc = new Int32Array(steps);
    this.slots = new Int32Array(steps * width);
    this.now = new Int32Array(width);
    this.seen = new Int32Array(steps);
  }

  clear(): void {
    this.size = 0;
    if (++this.turn > 0x7ffffff0) {
      this.seen.fill(0);
      this.turn = 1;
    }
  }

  has(pc: number): boolean {
    return this.seen[pc] === this.turn;
  }

  mark(pc: number): void {
    this.seen[pc] = this.turn;
  }

  add(pc: number): void {
    const o = this.size * this.width;
    for (let k = 0; k < this.width; k++) this.slots[o + k] = this.now[k]!;
    this.pc[this.size++] = pc;
  }

  saved(i: number): number[] {
    return Array.from(this.slots.subarray(i * this.width, (i + 1) * this.width));
  }
}

const KEEP = 200;
const patterns = new Map<string, Pattern | null>();

/** The pattern, made once and kept, or `null` when it is not valid. */
export function patternOf(source: string): Pattern | null {
  let p = patterns.get(source);
  if (p === undefined) {
    try {
      p = new Pattern(source);
    } catch {
      p = null; // the compiler rejects invalid patterns (E2043)
    }
    if (patterns.size >= KEEP) patterns.delete(patterns.keys().next().value!);
    patterns.set(source, p);
  }
  return p;
}

/** Why a pattern is not valid, or `null` when it is. */
export function patternProblem(source: string): string | null {
  try {
    new Pattern(source);
    return null;
  } catch (e) {
    return e instanceof Error ? e.message : String(e);
  }
}
