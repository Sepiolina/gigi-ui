import { describe, expect, it } from "vitest";
import { applyEdits, diffText, invertEdits, mapEdits, mapPos } from "./edits.js";

describe("text edits", () => {
  it("applies unsorted, non-overlapping edits against the original text", () => {
    const t = "hello world";
    expect(applyEdits(t, [{ from: 6, to: 11, insert: "there" }, { from: 0, to: 5, insert: "hi" }])).toBe(
      "hi there",
    );
    expect(() => applyEdits(t, [{ from: 0, to: 5, insert: "" }, { from: 3, to: 4, insert: "" }])).toThrow();
  });

  it("inverts edits", () => {
    const t = "abcdef";
    const edits = [{ from: 1, to: 2, insert: "XYZ" }, { from: 4, to: 6, insert: "" }];
    const after = applyEdits(t, edits);
    expect(applyEdits(after, invertEdits(t, edits))).toBe(t);
  });

  it("diffs to one minimal edit without splitting surrogate pairs", () => {
    expect(diffText("abc", "abc")).toEqual([]);
    expect(diffText("let x = 1", "let y = 1")).toEqual([{ from: 4, to: 5, insert: "y" }]);
    const a = "x😀y";
    const b = "x😃y";
    const [e] = diffText(a, b);
    expect(e).toEqual({ from: 1, to: 3, insert: "😃" });
    expect(applyEdits(a, diffText(a, b))).toBe(b);
    expect(applyEdits("สวัสดี", diffText("สวัสดี", "สวัสดีครับ"))).toBe("สวัสดีครับ");
  });

  it("maps positions through edits", () => {
    const edits = [{ from: 2, to: 2, insert: "abc" }, { from: 5, to: 8, insert: "Z" }];
    expect(mapPos(1, edits)).toBe(1);
    expect(mapPos(2, edits, -1)).toBe(2);
    expect(mapPos(2, edits, 1)).toBe(5);
    expect(mapPos(6, edits, -1)).toBe(8);
    expect(mapPos(6, edits, 1)).toBe(9);
    expect(mapPos(10, edits)).toBe(10 + 3 - 2);
  });

  it("rebases concurrent edits so both orders give the same text", () => {
    const base = "station A {\n  layout { }\n}\n";
    const remote = [{ from: 21, to: 22, insert: "Button()" }];
    const local = [{ from: 0, to: 0, insert: "// c\n" }, { from: 10, to: 10, insert: "!" }];
    const viaRemote = applyEdits(applyEdits(base, remote), mapEdits(local, remote, "after"));
    const viaLocal = applyEdits(applyEdits(base, local), mapEdits(remote, local, "before"));
    expect(viaRemote).toBe(viaLocal);

    // Concurrent inserts at the same offset: remote ("before") first, local after.
    const r2 = [{ from: 3, to: 3, insert: "R" }];
    const l2 = [{ from: 3, to: 3, insert: "L" }];
    const a = applyEdits(applyEdits("abcdef", r2), mapEdits(l2, r2, "after"));
    const b = applyEdits(applyEdits("abcdef", l2), mapEdits(r2, l2, "before"));
    expect(a).toBe("abcRLdef");
    expect(b).toBe(a);
  });

  it("does not let a replaced range swallow a concurrent insert at its edge", () => {
    const base = "0123456789";
    const remote = [{ from: 2, to: 5, insert: "xx" }];
    const local = [{ from: 5, to: 5, insert: "L" }];
    const a = applyEdits(applyEdits(base, remote), mapEdits(local, remote, "after"));
    const b = applyEdits(applyEdits(base, local), mapEdits(remote, local, "before"));
    expect(a).toBe("01xxL56789");
    expect(b).toBe(a);
  });
});
