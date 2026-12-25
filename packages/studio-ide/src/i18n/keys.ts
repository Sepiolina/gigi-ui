/**
 * Every text of Studio that needs a translation (A-69), read from the sources, for
 * `catalog.test.ts`. Not part of Studio itself: it reads files.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { BUILTIN_DESCRIPTORS } from "@gembarq/ir-types";
import { HTTP_STATUS_WORDS } from "@gembarq/runtime-core";
import ts from "typescript";
import { nameWords } from "../model/catalog.js";
import { tableTexts } from "./index.js";

const ROOT = join(import.meta.dirname, "../../../..");
const CALLS = new Set(["tr", "trParts", "said"]);

function filesIn(dir: string, wanted: RegExp): string[] {
  return readdirSync(join(ROOT, dir), { recursive: true, encoding: "utf8" })
    .filter((f) => wanted.test(f) && !/\.(test|generated|fixture)\./.test(f))
    .map((f) => join(ROOT, dir, f));
}

/** The TypeScript in a file: all of it, or the scripts and the `{…}` of a component. */
function* pieces(file: string, source: string): Generator<string> {
  if (!file.endsWith(".svelte")) return void (yield source);
  // A call in the markup reads the same with nothing around it.
  for (const m of source.matchAll(/(?<![\w.$])(?:tr|trParts)\(/g)) yield callAt(source, m.index);
  // An attribute is as it stands; in braces it is TypeScript.
  for (const m of source.matchAll(/<Words\s+text=(?:"([^"]*)"|\{("(?:[^"\\]|\\.)*")\})/g)) yield `tr(${m[2] ?? JSON.stringify(m[1])})`;
}

/** The call that starts at `from`, with its closing bracket. */
function callAt(source: string, from: number): string {
  let depth = 0;
  let quote = "";
  for (let i = source.indexOf("(", from); i < source.length; i++) {
    const c = source[i]!;
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'" || c === "`") quote = c;
    else if (c === "(") depth++;
    else if (c === ")" && --depth === 0) return source.slice(from, i + 1);
  }
  return "";
}

/** The texts written out in one argument: `"a"`, or both of `x ? "a" : "b"`. With `values`, one that has `${…}` in it counts too, as `{1}`, `{2}`, … */
function literals(n: ts.Expression, values = false): string[] {
  if (ts.isStringLiteralLike(n)) return [n.text];
  if (values && ts.isTemplateExpression(n)) return [n.head.text + n.templateSpans.map((s, i) => `{${i + 1}}${s.literal.text}`).join("")];
  if (ts.isConditionalExpression(n)) return [...literals(n.whenTrue, values), ...literals(n.whenFalse, values)];
  return ts.isParenthesizedExpression(n) ? literals(n.expression, values) : [];
}

function fromTypeScript(out: Map<string, string>): void {
  for (const file of filesIn("packages/studio-ide/src", /\.(ts|svelte)$/)) {
    for (const piece of pieces(file, readFileSync(file, "utf8"))) {
      const visit = (n: ts.Node): void => {
        if (ts.isCallExpression(n) && ts.isIdentifier(n.expression) && CALLS.has(n.expression.text) && n.arguments[0])
          for (const t of literals(n.arguments[0])) out.set(t, relative(ROOT, file));
        ts.forEachChild(n, visit);
      };
      visit(ts.createSourceFile(file, piece, ts.ScriptTarget.Latest, false));
    }
  }
}

/** `say!("When {1} changes", …)` and `text!("{1} is empty")` of the edit engine. */
function fromRust(out: Map<string, string>): void {
  for (const file of filesIn("crates/gembarq-edit/src", /\.rs$/)) {
    const source = readFileSync(file, "utf8").split("#[cfg(test)]")[0]!;
    for (const m of source.replace(/^\s*\/\/.*$/gm, "").matchAll(/\b(?:say|text)!\(\s*("(?:[^"\\]|\\.)*")/g)) out.set(JSON.parse(m[1]!) as string, relative(ROOT, file));
  }
}

/** What the runtime writes to an app's log, which Studio shows next to the preview. */
function fromRuntimeLog(out: Map<string, string>): void {
  for (const file of filesIn("packages/runtime-core/src", /engine.*\.ts$/)) {
    const visit = (n: ts.Node): void => {
      if (ts.isCallExpression(n) && n.expression.getText().endsWith(".logger.log") && n.arguments[2]) for (const t of literals(n.arguments[2], true)) out.set(t, relative(ROOT, file));
      ts.forEachChild(n, visit);
    };
    visit(ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true));
  }
}

/** What is wrong with a `<app>.mocks.json` (A-73): which argument of a call has the words. */
const MISTAKE_CALLS: Readonly<Record<string, number>> = { no: 0, say: 1, check: 2 };
function fromMockFile(out: Map<string, string>): void {
  for (const file of filesIn("packages/mock-sim/src", /(?:json-text|scenario-file)\.ts$/)) {
    const names = new Map<string, string>();
    const visit = (n: ts.Node): void => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.initializer && ts.isStringLiteralLike(n.initializer)) names.set(n.name.text, n.initializer.text);
      const words = ts.isCallExpression(n) && ts.isIdentifier(n.expression) ? n.arguments[MISTAKE_CALLS[n.expression.text] ?? -1] : undefined;
      if (words) for (const t of ts.isIdentifier(words) ? [names.get(words.text)] : literals(words, true)) if (t) out.set(t, relative(ROOT, file));
      const list = ts.isPropertyAssignment(n) && n.name.getText() === "text" ? n.initializer : undefined;
      if (list) for (const t of literals(list)) out.set(t, relative(ROOT, file));
      ts.forEachChild(n, visit);
    };
    visit(ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true));
  }
}

/** The words of the descriptors, which Studio and the compiler both read. */
function fromDescriptors(out: Map<string, string>): void {
  const add = (text: string | null | undefined): void => void (text && out.set(text, "descriptors"));
  const d = BUILTIN_DESCRIPTORS;
  Object.values(d.trigger_words).forEach(add);
  for (const w of Object.values(d.widgets)) {
    add(w.noun?.word);
    for (const [name, p] of Object.entries(w.props)) [nameWords(name), p.doc].forEach(add);
  }
  for (const [name, p] of Object.entries(d.common_widget_props)) [nameWords(name), p.doc].forEach(add);
  for (const b of Object.values(d.behaviors)) {
    add(b.noun?.word);
    for (const [name, p] of Object.entries(b.props)) [nameWords(name), p.doc].forEach(add);
    Object.keys(b.expressions).forEach((e) => add(nameWords(e)));
    for (const [name, a] of Object.entries(b.actions)) if (a.async && a.return_ty.startsWith("Result")) add(nameWords(name));
  }
  for (const f of d.functions) {
    [f.doc, f.words?.says, f.words?.asks, f.words?.names].forEach(add);
    // `does {0} contain {1}`: what the engine says for `not contains(…)`.
    const rest = f.words?.asks?.startsWith("does {0} ") ? f.words.asks.slice("does {0} ".length) : null;
    if (rest) [`does {0} not ${rest}`, `{0} does not ${rest}`].forEach(add);
  }
  for (const t of d.themes) [t.label, t.doc].forEach(add);
  Object.values(HTTP_STATUS_WORDS).forEach(add);
}

/** The example apps of the start page. */
function fromExamples(out: Map<string, string>): void {
  const source = readFileSync(join(ROOT, "apps/studio-tauri/src/boot.ts"), "utf8");
  for (const m of source.matchAll(/^ {4}(?:title|blurb): ("(?:[^"\\]|\\.)*"),$/gm)) out.set(JSON.parse(m[1]!) as string, "apps/studio-tauri/src/boot.ts");
}

/** The texts in a Rust file, without those of its tests. */
function* rustTexts(file: string): Generator<string> {
  const source = readFileSync(file, "utf8").split("#[cfg(test)]")[0]!;
  // Comments and characters such as '"' go first, so that every quote belongs to a text. A part
  // that a message is searched for is not one, nor is what a bug in the compiler says.
  for (const [all, raw] of source.matchAll(/\/\/.*|'(?:\\[^']+|[^'\\]|\\')'|r#"[\s\S]*?"#|(?:contains|_with|expect)\("[^"]*"|assert!\([^;]*;|"((?:[^"\\]|\\[\s\S])*)"/g))
    if (raw !== undefined && all) yield raw.replace(/\\\n\s*/g, "").replace(/\\(.)/g, (_, c: string) => (c === "n" ? "\n" : c));
}

/**
 * What the compiler and the desktop shell may say, as `message()` looks it up: `{name}` in their
 * texts is `{1}`, `{2}`, … here, and so is a `{1}` that they show. It holds every text of those files, so also some that nobody sees.
 */
export function compilerTexts(): Set<string> {
  const out = new Set<string>();
  const files = [...["sema", "syntax", "edit"].map((c) => `crates/gembarq-${c}/src`), "apps/studio-tauri/src-tauri/src"].flatMap((dir) => filesIn(dir, /\.rs$/));
  for (const text of files.flatMap((f) => [...rustTexts(f)])) {
    out.add(text);
    let n = 0;
    out.add(text.replace(/\{\{\d+\}\}|\{\{\{\w*\}\}\}|\{\{|\}\}|\{[a-z_0-9]*(?::[^}]*)?\}/g, (p) => (p === "{{" ? "{" : p === "}}" ? "}" : `{${++n}}`)));
  }
  return out;
}

/** What the parser says about a mistake and how to fix it, with `x` for the values. */
export function parserMessages(): string[] {
  const files = filesIn("crates/gembarq-syntax/src", /(?:^|\/)(?:lexer|parser|report|grammar\/\w+)\.rs$/);
  return files.flatMap((f) => [...rustTexts(f)]).filter((t) => /[a-z] /.test(t)).map((t) => t.replace(/\{[a-z]*\}/g, "x"));
}

/** Every text and where it is, or was last seen. Import the models before: their tables add themselves. */
export function allTexts(): Map<string, string> {
  const out = new Map<string, string>();
  fromTypeScript(out);
  fromRust(out);
  fromRuntimeLog(out);
  fromMockFile(out);
  fromDescriptors(out);
  fromExamples(out);
  for (const t of tableTexts) if (!out.has(t)) out.set(t, "a table");
  return out;
}
