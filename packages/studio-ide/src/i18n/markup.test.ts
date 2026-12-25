import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse, type AST } from "svelte/compiler";
import { describe, expect, it } from "vitest";

const UI = join(import.meta.dirname, "../ui");
/** Attributes that people see or hear. */
const SHOWN = new Set(["title", "aria-label", "placeholder", "label", "alt"]);
/** Elements that hold code, keys and commands: the same in every language. */
const CODE = new Set(["code", "kbd", "pre", "style", "script"]);
/** Names, and examples of what to type. */
const SAME = new Set(["Gembarq", "Gembarq Studio", "HttpStream", "erp", "px", "JSON", "Fira Code", "config", "global", "local", "on", "none"]);
/** Paths, addresses, patterns and JSON to show what to type: `C:\packages`, `SN-[0-9]+`. */
const SAMPLE = /^(?:\/|https?:|[A-Z]:\\|\\\\|\{)|\[0-9\]/;

/** The words of a component that are written in the markup as they are, without `tr`. */
function bareWords(source: string): string[] {
  const out: string[] = [];
  const add = (text: string): void => {
    const words = text.replace(/\s+/g, " ").trim();
    if (/[A-Za-z]{2}/.test(words) && !SAME.has(words) && !SAMPLE.test(words)) out.push(words);
  };
  /** The texts an expression may give: `x ? "a" : "b"`, `x ?? "a"`, or one with values in it. */
  const say = (e: unknown): void => {
    const n = e as { type: string; value?: unknown; quasis?: { value: { cooked: string } }[] } & Record<string, unknown>;
    if (n.type === "Literal" && typeof n.value === "string") add(n.value);
    else if (n.type === "TemplateLiteral") for (const q of n.quasis!) add(q.value.cooked);
    else if (n.type === "ConditionalExpression") [n["consequent"], n["alternate"]].forEach(say);
    else if (n.type === "LogicalExpression") [n["left"], n["right"]].forEach(say);
  };
  const visit = (node: unknown): void => {
    if (Array.isArray(node)) return node.forEach(visit);
    if (typeof node !== "object" || node === null || !("type" in node)) return;
    const n = node as AST.BaseNode & Record<string, unknown>;
    if (n.type === "Text") return add((n as unknown as AST.Text).data);
    if (n.type === "ExpressionTag") return say(n["expression"]);
    if (n.type === "RegularElement" && CODE.has(n["name"] as string)) return;
    if (n.type === "Attribute") {
      const parts = [n["value"]].flat() as { type?: string }[];
      if (SHOWN.has(n["name"] as string)) for (const p of parts) if (p?.type) visit(p);
      return;
    }
    for (const key of ["attributes", "fragment", "nodes", "consequent", "alternate", "body", "fallback", "pending", "then", "catch"]) visit(n[key]);
  };
  visit(parse(source, { modern: true }).fragment.nodes);
  return out;
}

describe("the screens of Studio", () => {
  it("finds words without a translation", () => {
    expect(bareWords(`<p title="Tip">Hello {name} <code>gembarq-c check</code></p>{#if x}<b>there</b>{:else}{tr("Fine")}{/if}`)).toEqual(["Tip", "Hello", "there"]);
    expect(bareWords(`<p aria-label={x ? "One" : tr("Two")}>{n === 1 ? "error" : `+"`${n} errors`"+`}</p>`)).toEqual(["One", "error", "errors"]);
  });

  it.each(readdirSync(UI).filter((f) => f.endsWith(".svelte")))("%s says everything with tr", (file) => {
    expect(bareWords(readFileSync(join(UI, file), "utf8"))).toEqual([]);
  });
});
