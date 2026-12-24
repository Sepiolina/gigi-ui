import { describe, expect, it } from "vitest";
import { BUILTIN_DESCRIPTORS } from "@gembarq/ir-types";
import { Pattern, patternOf, patternProblem } from "./pattern.js";
import { looksLike, textFunction } from "./text-tools.js";
import { WordFinder } from "./word-finder.js";

/** The same numbers every run, so a failure can be repeated. */
function dice(seed: number): (n: number) => number {
  let s = seed;
  return (n) => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return Math.floor((s / 2 ** 32) * n);
  };
}

const call = (name: string, ...args: (string | string[])[]) => textFunction(name, args);

/** Like `RegExp`, with `-1` for a group that took no part. */
function native(source: string, text: string): number[][] {
  return Array.from(text.matchAll(new RegExp(source, "dgmu")), (m) =>
    Array.from({ length: m.length }, (_, i) => (m as unknown as { indices: ([number, number] | undefined)[] }).indices[i] ?? [-1, -1]).flat(),
  );
}

describe("patterns", () => {
  it("finds what the browser's own RegExp finds", () => {
    const roll = dice(7);
    const pick = <T>(xs: readonly T[]): T => xs[roll(xs.length)]!;
    const atoms = ["a", "b", "0", "-", ".", "\\d", "\\w", "\\s", "\\S", "\\D", "\\W", "[ab]", "[^a]", "[a-c0-3]", "[^\\d\\n]", "é", "😀", "[😀-😂]", "\\.", "\\n"];
    /** A pattern, and whether it fits an empty text. */
    const make = (depth: number): readonly [string, boolean] => {
      let out = "";
      let empty = true;
      for (let i = roll(3) + 1; i > 0; i--) {
        const kind = depth === 0 ? 0 : roll(8);
        if (kind === 7) {
          out += pick(["^", "$", "\\b"]);
          continue;
        }
        let none = false;
        if (kind < 5) out += pick(atoms);
        else {
          const [a, b] = [make(depth - 1), roll(2) ? make(depth - 1) : null];
          out += `${pick(["(", "(?:"])}${a[0]}${b ? `|${b[0]}` : ""})`;
          none = a[1] || (b?.[1] ?? false);
        }
        // Repeating something empty is refused by the compiler, and RegExp has rules of its own there.
        if (!none && roll(3) === 0) {
          const times = pick(["*", "+", "?", "{2}", "{1,2}", "{2,}", "{0,2}"]);
          out += times + pick(["", "", "?"]);
          none = ["*", "?", "{0,2}"].includes(times);
        }
        empty &&= none;
      }
      return [out, empty];
    };
    let tried = 0;
    let hits = 0;
    for (let i = 0; i < 6000; i++) {
      const [source] = make(2);
      const p = new Pattern(source);
      for (let k = 0; k < 4; k++) {
        const text = Array.from({ length: roll(14) }, () => pick(["a", "b", "c", "0", "7", "-", ".", " ", "\n", "\r\n", "é", "😀", "😁"])).join("");
        const want = native(source, text);
        const got = Array.from(p.all(text), (h) => [...h]);
        expect(got, `${source} in ${JSON.stringify(text)}`).toEqual(want);
        expect(p.fits(text), `${source} is ${JSON.stringify(text)}`).toBe(new RegExp(`^(?:${source})$`, "u").test(text));
        tried++;
        hits += want.length;
      }
    }
    expect(tried).toBeGreaterThan(8000);
    expect(hits).toBeGreaterThan(8000);
  });

  it("repeats groups the way RegExp does", () => {
    for (const [source, text] of [
      ["(?:(a)|b)+", "ab"],
      ["((a)|(b)){2}", "ab"],
      ["(a|ab)(c|bcd)(d?)", "abcd"],
      ["(\\w+?)-(\\d+)?", "sn-12 x-"],
      ["(?:(\\d+)[,;])+", "1,22;333,"],
    ] as const) {
      expect(Array.from(new Pattern(source).all(text), (h) => [...h])).toEqual(native(source, text));
    }
  });

  it("stays quick on texts that would freeze RegExp", () => {
    const text = `${"a".repeat(50_000)}!`;
    const start = performance.now();
    expect(new Pattern("(a+)+$").search(text)).toBeNull();
    expect(new Pattern("(?:a|aa)+b").search(text)).toBeNull();
    expect(new Pattern("(\\w+\\s?)+:").fits(text)).toBe(false);
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it("says what is wrong with a pattern", () => {
    expect(patternProblem("SN-[0-9]{6}")).toBeNull();
    expect(patternProblem("SN-(")).toBe("missing ')'");
    expect(patternProblem("[a")).toBe("missing ']'");
    expect(patternProblem("*a")).toContain("nothing before it");
    expect(patternProblem("(?=a)")).toContain("groups");
    expect(patternProblem("a{3,1}")).toContain("wrong way round");
    expect(patternOf("(")).toBeNull();
    expect(patternOf("a+")).toBe(patternOf("a+"));
  });
});

describe("many words at once", () => {
  it("finds the same words as looking for each of them", () => {
    const roll = dice(11);
    const word = (n: number): string => Array.from({ length: roll(n) + 1 }, () => "abc"[roll(3)]).join("");
    for (let i = 0; i < 2000; i++) {
      const words = Array.from({ length: roll(8) }, () => word(4));
      const text = word(20);
      const want = words.flatMap((w, n) => (text.includes(w) && words.indexOf(w) === n ? [n] : []));
      expect(new WordFinder(words).which(text), `${words.join()} in ${text}`).toEqual(want);
      expect(new WordFinder(words).any(text)).toBe(want.length > 0);
    }
  });

  it("does nothing for no words and empty words", () => {
    expect(new WordFinder([]).any("abc")).toBe(false);
    expect(new WordFinder(["", "b"]).which("abc")).toEqual([1]);
  });
});

describe("text functions", () => {
  const LOG = "2026-12-01 08:15:00 Serial: SN-104233; Torque = 12.5 Nm\r\nStep 2 FAIL E-17\r\n";

  it("has every function the compiler lists", () => {
    for (const f of BUILTIN_DESCRIPTORS.functions) {
      if (!f.host_capabilities?.includes("text")) continue;
      const args = f.args.map((a) => (a.ty.startsWith("List") ? ["a"] : "a"));
      expect(call(f.name, ...args), f.name).toBeDefined();
    }
    expect(call("nothing", "a")).toBeUndefined();
  });

  it("finds parts of a text", () => {
    expect(call("find", LOG, "SN-[0-9]+")).toBe("SN-104233");
    expect(call("find", LOG, "Torque = ([0-9.]+)")).toBe("12.5");
    expect(call("find", LOG, "SN-[A-Z]+")).toBeNull();
    expect(call("find", LOG, "^Step.*$")).toBe("Step 2 FAIL E-17");
    expect(call("find_all", LOG, "\\b[A-Z]+-[0-9]+\\b")).toEqual(["SN-104233", "E-17"]);
    expect(call("find_parts", LOG, "(\\w+) = ([0-9.]+) (Nm)?(kg)?")).toEqual(["Torque", "12.5", "Nm", ""]);
    expect(call("find_parts", LOG, "(x)(y)")).toEqual([]);
    expect(call("find_between", LOG, "Serial: ", ";")).toBe("SN-104233");
    expect(call("find_between", LOG, "Torque = ", "")).toBe("12.5 Nm");
    expect(call("find_between", LOG, "Line: ", ";")).toBeNull();
    expect(call("find_words", LOG, ["ERROR", "FAIL", "E-17"])).toEqual(["FAIL", "E-17"]);
    expect(call("contains_any", LOG, ["fail"])).toBe(false);
  });

  it("checks a whole text", () => {
    expect(call("matches", "SN-104233", "SN-[0-9]{6}")).toBe(true);
    expect(call("matches", "SN-104233 ", "SN-[0-9]{6}")).toBe(false);
    expect(call("matches", "a\nb", "a|b")).toBe(false);
    for (const [t, m, yes] of [
      ["SN-1", "SN-*", true], ["SN-", "SN-*", true], ["XSN-1", "SN-*", false], ["report_01.csv", "*_??.csv", true],
      ["report_1.csv", "*_??.csv", false], ["", "", true], ["", "*", true], ["a", "", false], ["aXbXc", "a*X*c", true], ["a.c", "a?c", true], ["1+1", "1+?", true],
    ] as const) expect(looksLike(t, m), `${t} ~ ${m}`).toBe(yes);
    const start = performance.now();
    expect(looksLike("a".repeat(20_000), `${"*a".repeat(20)}*b`)).toBe(false);
    expect(performance.now() - start).toBeLessThan(1500);
  });

  it("changes and cuts texts", () => {
    expect(call("replace", "a.b.c", ".", "$&")).toBe("a$&b$&c");
    expect(call("replace", "abc", "", "x")).toBe("abc");
    expect(call("replace_pattern", "a  b \t c", "[ \\t]+", " ")).toBe("a b c");
    expect(call("replace_pattern", "abc", "b", "$1")).toBe("a$1c");
    expect(call("split", "a,b,,c", ",")).toEqual(["a", "b", "", "c"]);
    expect(call("split", "", ",")).toEqual([]);
    expect(call("lines", "a\r\nb\n\nc\n")).toEqual(["a", "b", "", "c"]);
    expect(call("join", ["a", "b"], ", ")).toBe("a, b");
  });

  it("keeps the last answer for a large text", () => {
    const text = `${LOG.repeat(1000)}SN-9`;
    const all = call("find_all", text, "SN-[0-9]+$");
    expect(all).toEqual(["SN-9"]);
    expect(call("find_all", text, "SN-[0-9]+$")).toBe(all);
    expect(call("find_all", `${text}9`, "SN-[0-9]+$")).toEqual(["SN-99"]);
    expect(call("find_all", text, "E-[0-9]+$")).toHaveLength(1000);
  });

  it("reads numbers and times, and says none for anything else", () => {
    expect(call("to_int", " 42 ")).toBe(42);
    expect(call("to_int", "4.5")).toBeNull();
    expect(call("to_int", "")).toBeNull();
    expect(call("to_int", "99999999999999999999")).toBeNull();
    expect(call("to_float", "12.5")).toBe(12.5);
    expect(call("to_float", "12,5")).toBe(12.5);
    expect(call("to_float", "-1e3")).toBe(-1000);
    for (const bad of ["", "abc", "0x10", "Infinity", "1,234,567", "12 Nm"]) expect(call("to_float", bad), bad).toBeNull();
    expect(call("to_time", "2026-12-01T08:15:00Z")).toBe("2026-12-01T08:15:00.000Z");
    expect(call("to_time", "2026-02-31")).toBeNull();
    expect(call("to_time", "yesterday")).toBeNull();
  });
});
