/**
 * The answers of a question in the Event Sheet (A-50): what is sent with it, which answers have
 * no row yet, and adding one that does the same as another. Works on the source of the `match`,
 * so every change is one `replace_stmt` and one undo step. Pure: no DOM.
 */
import { tr } from "../i18n/index.js";
import { BUILTIN_DESCRIPTORS, type DescriptorCatalog } from "@gembarq/ir-types";
import type { BranchView, StationView, StmtView, ViewModel } from "@gembarq/ir-types/edit";
import { HTTP_STATUS_WORDS } from "@gembarq/runtime-core";
import { alertCall, openButtons } from "./alerts.js";
import { describePattern, nameWords, valueWords } from "./catalog.js";
import { splitArgs } from "./forms.js";

/** Whether an answer's pattern is about something that went wrong. */
export function isProblem(pattern: string | null | undefined): boolean {
  return /^Err\b/.test((pattern ?? "").trim());
}

/** `match await Mes.login(…)` → `["Mes", "login", "…"]`. */
function askParts(head: string): [obj: string, name: string, args: string] | null {
  const m = /^match\s+await\s+(\w+)\.(\w+)\(([\s\S]*)\)$/.exec(head.trim());
  return m ? [m[1]!, m[2]!, m[3]!] : null;
}

function behaviorAction(view: ViewModel, station: StationView | null, name: string, action: string, catalog: DescriptorCatalog) {
  const b = [...(station?.behaviors ?? []), ...view.behaviors].find((x) => x.name === name);
  return b ? catalog.behaviors[b.kind]?.actions[action] : undefined;
}

/** One value that goes with a question, in words: `badge` ← `the badge`. */
export interface SentValue {
  readonly name: string;
  readonly value: string;
}

/**
 * What a question sends, or `null` when the head is not a question. A record written in place
 * (`{ badge: local.badge }`) shows its fields.
 */
export function sentValues(head: string, view: ViewModel, station: StationView | null, catalog: DescriptorCatalog = BUILTIN_DESCRIPTORS): SentValue[] | null {
  const ask = askParts(head);
  if (!ask) return null;
  const [obj, name, src] = ask;
  const names =
    view.apis.find((a) => a.name === obj)?.endpoints.find((e) => e.name === name)?.params.map((p) => p.name) ??
    behaviorAction(view, station, obj, name, catalog)?.args.map((a) => a.name) ?? [];
  return splitArgs(src)
    .filter(Boolean)
    .flatMap((arg, i) => {
      const rec = /^\{([\s\S]*)\}$/.exec(arg);
      if (!rec) return [{ name: names[i] ? nameWords(names[i]!) : tr("value"), value: valueWords(arg) }];
      return splitArgs(rec[1]!)
        .filter(Boolean)
        .map((f) => {
          const at = f.indexOf(":");
          return at < 0 ? { name: nameWords(f), value: valueWords(f) } : { name: nameWords(f.slice(0, at).trim()), value: valueWords(f.slice(at + 1)) };
        });
    });
}

/** Lower-case names a pattern gives to its block (`Err(e)` → `e`). */
export function binders(pattern: string): string[] {
  return [...pattern.replace(/"(?:[^"\\]|\\.)*"/g, "").matchAll(/(?<![\w.])[a-z]\w*/g)].map((m) => m[0]).filter((n) => !["true", "false", "none"].includes(n));
}

/** An answer that can still get a row. */
export interface AnswerChoice {
  readonly pattern: string;
  readonly label: string;
  /** The heading it is listed under, when it is not about success or trouble. */
  readonly group?: string;
}

const FILE_PROBLEMS = ["Err(NotFound(_))", "Err(Permission(_))", "Err(TooLarge(_))", "Err(Io(_))"];
const SERVER_PROBLEMS = ["Err(Timeout)", "Err(Network(_))", ...Object.keys(HTTP_STATUS_WORDS).map((c) => `Err(Status(${c}, _))`), "Err(Status(_, _))", "Err(Denied(_))", "Err(Decode(_))"];

/** Names given away do not matter for whether two patterns catch the same: `Err(e)` = `Err(_)`. */
const shape = (p: string): string => p.trim().startsWith('"') ? p.trim() : p.replace(/\s+/g, "").replace(/(?<![\w.])[a-z_]\w*/g, "_");
const REST = "Err(_)";

/** Answers of the question `head` without a row in `arms`, in words; empty for other `match`es. */
export function openAnswers(head: string, arms: readonly BranchView[], view: ViewModel, station: StationView | null, catalog: DescriptorCatalog = BUILTIN_DESCRIPTORS): AnswerChoice[] {
  const ask = askParts(head);
  if (!ask) return [];
  const buttons = openButtons(head, arms);
  if (buttons.length) return buttons.map((b) => ({ ...b, group: tr("Buttons") }));
  const have = new Set(arms.map((a) => shape(a.condSrc ?? "")));
  if (have.has("_")) return [];
  const choose = alertCall(head)?.action === "choose";
  if (choose || behaviorAction(view, station, ask[0], ask[1], catalog)?.return_ty.endsWith("?")) {
    return [choose ? "Some(choice)" : "Some(found)", "None"].filter((p) => !have.has(shape(p))).map((p) => ({ pattern: p, label: describePattern(p, false, head) ?? p }));
  }
  const isApi = view.apis.some((a) => a.name === ask[0]);
  const ret = isApi ? "HttpError" : (behaviorAction(view, station, ask[0], ask[1], catalog)?.return_ty ?? "");
  if (!isApi && !ret.startsWith("Result")) return [];
  const problems = ret.includes("HttpError") ? SERVER_PROBLEMS : ret.includes("FileError") ? FILE_PROBLEMS : [];
  const all: AnswerChoice[] = problems.map((p) => ({ pattern: p, label: describePattern(p) ?? p }));
  if (!arms.some((a) => /^Ok\b/.test((a.condSrc ?? "").trim()))) all.unshift({ pattern: "Ok(answer)", label: tr("If it worked") });
  all.push({ pattern: REST, label: tr("For any other problem") });
  return all.filter((a) => !have.has(shape(a.pattern)));
}

/** The statements of an answer as written: `Err(_) => stop` → `stop`, a block without its braces. */
export function armBody(text: string, arm: BranchView): string {
  const src = text.slice(arm.span.from, arm.span.to);
  const at = src.indexOf("=>", src.indexOf(arm.condSrc ?? "") + (arm.condSrc ?? "").length);
  const body = src.slice(at + 2).trim().replace(/,$/, "").trim();
  return /^\{[\s\S]*\}$/.test(body) ? body.slice(1, -1).trim() : body;
}

/** The source of `match` `m` with other steps for its answer `arm`. */
export function withSteps(text: string, m: StmtView, arm: BranchView, body: string): string {
  const src = text.slice(arm.span.from, arm.span.to);
  const at = src.indexOf("=>", src.indexOf(arm.condSrc ?? "") + (arm.condSrc ?? "").length);
  return `${text.slice(m.span.from, arm.span.from)}${src.slice(0, at)}=> {\n${body}\n}${text.slice(arm.span.to, m.span.to)}`;
}

/** Answers a new row for `pattern` can copy: they have steps, and use no name the row lacks. */
export function copyable(text: string, arms: readonly BranchView[], pattern: string): BranchView[] {
  const has = new Set(binders(pattern));
  return arms
    .filter((a) => {
      if (a.body.length === 0) return false;
      const body = armBody(text, a);
      return binders(a.condSrc ?? "").every((n) => has.has(n) || !new RegExp(`(?<![\\w.])${n}\\b`).test(body));
    })
    .sort((a, b) => Number(isProblem(b.condSrc)) - Number(isProblem(a.condSrc)));
}

/**
 * The source of `match` `m` with a row for `pattern` that does `body`. A row stands before the
 * ones that catch everything it does (`Err(_)`, `_`), or it would never be reached.
 */
export function withAnswer(text: string, m: StmtView, pattern: string, body: string): { readonly src: string; readonly index: number } {
  const arms = m.arms ?? [];
  const src = text.slice(m.span.from, m.span.to);
  const wide = shape(pattern) === "_" ? 3 : shape(pattern) === REST ? 2 : /^Err\(Status\(_,/.test(shape(pattern)) ? 1 : 0;
  const before = arms.find((a) => {
    const s = shape(a.condSrc ?? "");
    return (s === "_" && wide < 3) || (isProblem(pattern) && ((s === REST && wide < 2) || (s === "Err(Status(_,_))" && wide < 1 && /^Err\(Status/.test(pattern))));
  });
  const row = `${pattern} => {\n${body}\n}\n`;
  const at = before ? before.span.from - m.span.from : src.lastIndexOf("}");
  return { src: `${src.slice(0, at)}${before ? "" : "\n"}${row}${src.slice(at)}`, index: before ? arms.indexOf(before) : arms.length };
}
