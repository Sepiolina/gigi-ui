/**
 * Suggestions while typing `.gembarq` source (A-47): the names in scope, what follows a dot,
 * settings, choices, triggers and actions, ready-made blocks, and words already in the file.
 *
 * One function serves the code editor and every small field: {@link suggestAt} reads the text up
 * to the cursor (it need not compile) and takes names and types from the last view that parsed.
 * A field in the Event Sheet or the Inspector asks as if its text stood in the file, see
 * {@link suggestIn}. Pure: no DOM.
 */
import { listTexts, tr } from "../i18n/index.js";
import { BUILTIN_DESCRIPTORS, type DescriptorCatalog } from "@gembarq/ir-types";
import type { FieldView, StationView, StmtView, ViewModel } from "@gembarq/ir-types/edit";
import { alertButtons, alertCall, alertChoices } from "./alerts.js";
import { BUILTIN_ENUMS, eachWidget, enumVariants, nameWords, triggerBinders, widgetInfo } from "./catalog.js";

export type SuggestKind =
  | "field" | "variable" | "device" | "widget" | "screen" | "api" | "choice" | "event" | "action"
  | "keyword" | "function" | "type" | "setting" | "block" | "recent" | "word";

export interface Suggestion {
  /** What the list shows and what typing filters on. */
  readonly label: string;
  /** What is inserted. `…` marks blanks the author fills in next. */
  readonly insert: string;
  readonly kind: SuggestKind;
  /** Short grey text: a type or where it comes from, in plain words. */
  readonly detail?: string;
  /** One or two sentences for the side panel. */
  readonly info?: string;
  /** Higher comes first among equally good matches. */
  readonly boost: number;
}

export interface SuggestResult {
  /** The range of the text the picked suggestion replaces (the word being typed). */
  readonly from: number;
  readonly to: number;
  readonly items: readonly Suggestion[];
}

interface Var {
  readonly name: string;
  readonly ty: string;
}

/** An open bracket before the cursor, with the text that introduces it (`station Login`). */
interface Frame {
  readonly open: "{" | "(" | "[" | "text" | "${";
  readonly head: string;
  /** Where the current statement, setting or item starts. */
  seg: number;
  readonly lets: Var[];
}

/** The functions of the language, from the catalog the compiler reads (A-62). */
const FUNCTIONS: readonly { name: string; args: string; ret: string; info: string }[] = BUILTIN_DESCRIPTORS.functions.map((f) => ({
  name: f.name,
  args: f.args.map((a, i) => (i > 0 ? (a.sample ?? "…") : "…")).join(", "),
  ret: f.return_ty === "Number" ? "" : f.return_ty,
  get info() {
    return tr(f.doc);
  },
}));

/** What an empty answer can be replaced with, where a value must be there. */
const FALLBACK: Readonly<Record<string, string>> = { String: '""', Int: "0", Float: "0.0" };

const KEYS: readonly string[] = [
  "Enter", "Escape", "Tab", "Space", "Backspace", "Up", "Down", "Left", "Right",
  ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`),
];

const BASIC_TYPES: readonly [string, string][] = [
  ["String", "text"], ["Int", "whole number"], ["Float", "number"], ["Bool", "yes or no"],
  ["Duration", "length of time"], ["Timestamp", "date and time"], ["List", "list"],
];
listTexts(BASIC_TYPES.map(([, words]) => words));

/** `String?` → `text, can be empty`: a type as an author says it. */
export function typeWords(ty: string): string {
  const t = ty.trim();
  if (t.endsWith("?")) return tr("{1}, can be empty", typeWords(t.slice(0, -1)));
  const list = /^List<(.+)>$/.exec(t);
  if (list) return tr("list of {1}", typeWords(list[1]!));
  const named = /^Behavior<(\w+)>$/.exec(t);
  if (named) return tr("a {1} of the app", nameWords(named[1]!).toLowerCase());
  const basic = BASIC_TYPES.find(([n]) => n === t)?.[1];
  return basic ? tr(basic) : t;
}

const KNOWN_HEAD = /^(station|config|global|local|behaviors|layout|events|api|enum|type|on|when|else|match|for)\b/;

/** Reads the text up to `pos` and returns the brackets still open there, or `null` in a comment. */
function frames(text: string, pos: number, typed: (frames: readonly Frame[], expr: string) => string): Frame[] | null {
  const root: Frame = { open: "{", head: "", seg: 0, lets: [] };
  const stack: Frame[] = [root];
  const top = (): Frame => stack[stack.length - 1]!;
  const endSeg = (i: number): void => {
    const f = top();
    const m = /^\s*let\s+(\w+)\s*=\s*([\s\S]+)$/.exec(text.slice(f.seg, i));
    if (m) f.lets.push({ name: m[1]!, ty: typed(stack, m[2]!) });
    f.seg = i + 1;
  };
  for (let i = 0; i < pos; i++) {
    const c = text[i]!;
    const f = top();
    if (f.open === "text") {
      if (c === "\\") i++;
      else if ((c === "{" || c === "}") && text[i + 1] === c && i + 1 < pos) i++;
      else if (c === "{") stack.push({ open: "${", head: "", seg: i + 1, lets: [] });
      // A string ends at its line's end: while typing, the closing quote may be missing.
      else if (c === '"' || c === "\n") {
        stack.pop();
        if (c === "\n" && top().open === "{") endSeg(i);
      }
      continue;
    }
    if (c === "/" && text[i + 1] === "/") {
      const nl = text.indexOf("\n", i);
      if (nl < 0 || nl >= pos) return null;
      const blank = text.slice(f.seg, i).trim() === "";
      i = nl;
      if (blank || f.open === "{") endSeg(nl);
      continue;
    }
    if (c === '"') stack.push({ open: "text", head: "", seg: i + 1, lets: [] });
    else if (c === "{" || c === "(" || c === "[") stack.push({ open: c, head: text.slice(f.seg, i).trim(), seg: i + 1, lets: [] });
    else if (c === "}" || c === ")" || c === "]") {
      if (stack.length > 1) stack.pop();
    } else if (c === ",") {
      // The commas of a condition list belong to its `on` / `when`.
      if (f.open !== "{" || !/^\s*(on|when|else)\s/.test(text.slice(f.seg, i))) endSeg(i);
    }
    else if (c === "\n" && f.open === "{") {
      // `on …` may continue with `when …` on the next line; everything else ends here.
      const seg = text.slice(f.seg, i);
      const next = /^\s*(\w*)/.exec(text.slice(i + 1, i + 200))?.[1];
      if (/^\s*on\s/.test(seg) && next === "when") continue;
      endSeg(i);
    }
  }
  return stack;
}

/** Splits on top-level commas. */
function splitTop(src: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  let quote = false;
  for (let i = 0; i < src.length; i++) {
    const c = src[i]!;
    if (quote) {
      if (c === "\\") i++;
      else if (c === '"') quote = false;
    } else if (c === '"') quote = true;
    else if ("([{<".includes(c)) depth++;
    else if (")]}>".includes(c)) depth--;
    else if (c === "," && depth === 0) {
      out.push(src.slice(from, i));
      from = i + 1;
    }
  }
  out.push(src.slice(from));
  return out.map((s) => s.trim()).filter(Boolean);
}

/** A field of a record type; `wire` is its name in JSON when written as `name as "wire"`. */
export interface RecordField extends Var {
  readonly wire?: string;
}

/** The fields of `type X = { … }` or `{ … }`; empty for anything else. */
export function recordFieldsOf(src: string): RecordField[] {
  const m = /\{([\s\S]*)\}/.exec(src);
  if (!m) return [];
  return splitTop(m[1]!.replace(/\/\/[^\n]*/g, "")).flatMap((f) => {
    const x = /^(\w+)\s*(?:as\s+"((?:[^"\\]|\\.)*)"\s*)?:\s*([\s\S]+)$/.exec(f);
    if (!x) return [];
    const wire = x[2]?.replace(/\\(.)/g, "$1").replace(/\{\{|\}\}/g, (b) => b[0]!);
    return [{ name: x[1]!, ty: x[3]!.trim(), ...(wire === undefined ? {} : { wire }) }];
  });
}

const HTTP_ERRORS: readonly [string, string][] = [
  ["Err(Timeout)", "it took too long"],
  ["Err(Network(msg))", "no connection"],
  ["Err(Status(…, _))", "the server answered with this number, such as 404"],
];
listTexts(HTTP_ERRORS.map(([, words]) => words));

/** What can be named at one place of the file: the screen, the values and their types. */
class Scope {
  readonly station: StationView | null;
  readonly vars: Var[] = [];

  constructor(
    readonly view: ViewModel,
    readonly text: string,
    readonly pos: number,
    readonly stack: readonly Frame[],
    readonly catalog: DescriptorCatalog,
  ) {
    const name = stack.map((f) => /^station\s+(\w+)/.exec(f.head)?.[1]).find(Boolean);
    this.station = view.stations.find((s) => s.name === name) ?? null;
    stack.forEach((f, i) => {
      this.bind(f.head, stack[i - 1]?.head ?? "");
      for (const l of f.lets) this.add(l.name, l.ty);
    });
    const last = stack[stack.length - 1]!;
    if (last.open === "{") this.bind(text.slice(last.seg, pos).trim(), last.head);
  }

  private add(name: string, ty: string): void {
    if (name === "_" || !name) return;
    const at = this.vars.findIndex((v) => v.name === name);
    if (at >= 0) this.vars.splice(at, 1);
    this.vars.push({ name, ty });
  }

  /** The names a header hands to the block it opens. */
  private bind(head: string, outer: string): void {
    const on = /^on\s+([\w.]+(?:\s+[\w.]+)?\s*(?:\([^()]*\))?)/.exec(head);
    if (on) for (const b of triggerBinders(this.view, this.station, on[1]!, this.catalog)) this.add(b.name, b.ty);
    const loop = /^for\s+(\w+)\s+in\s+([\s\S]+)$/.exec(head);
    if (loop) this.add(loop[1]!, elementOf(this.typeOf(loop[2]!)));
    for (const m of head.matchAll(/([\w.]+)\s+is\s+Some\((\w+)\)/g)) this.add(m[2]!, this.typeOf(m[1]!).replace(/\?$/, ""));
    const rows = /^DataTable\b[\s\S]*?\brows:\s*([\w.]+)/.exec(head);
    if (rows) this.add("row", elementOf(this.typeOf(rows[1]!)));
    const arm = /^([\s\S]+?)\s*=>/.exec(head);
    const subject = /(?:^|\s)match\s+([\s\S]+)$/.exec(outer)?.[1];
    if (arm && subject) {
      const ty = this.typeOf(subject);
      const res = /^Result<([\s\S]+),\s*(\w+)>$/.exec(ty);
      const p = arm[1]!;
      const ok = /^Ok\((\w+)\)/.exec(p) ?? /^Some\((\w+)\)/.exec(p);
      if (ok) this.add(ok[1]!, res ? res[1]! : ty.replace(/\?$/, ""));
      const err = /^Err\((\w+)\)/.exec(p);
      if (err && /^[a-z_]/.test(err[1]!)) this.add(err[1]!, res?.[2] ?? "HttpError");
      const inner = /\((?:Network|Decode|Denied)\((\w+)\)/.exec(p);
      if (inner) this.add(inner[1]!, "String");
    }
  }

  fields(scope: string): readonly FieldView[] {
    return scope === "local" ? (this.station?.locals ?? []) : scope === "global" ? this.view.globals : scope === "config" ? this.view.config : [];
  }

  record(ty: string): Var[] {
    const t = ty.trim().replace(/\?$/, "");
    if (t.startsWith("{")) return recordFieldsOf(t);
    if (t === "HttpError" || t === "FileError") return [{ name: "message", ty: "String" }];
    const decl = this.view.types.find((x) => x.name === t);
    return decl ? recordFieldsOf(decl.src) : [];
  }

  behavior(name: string): string | undefined {
    return [...(this.station?.behaviors ?? []), ...this.view.behaviors].find((b) => b.name === name)?.kind ?? this.catalog.singletons[name];
  }

  /** The record type that the `RecordStore` called `name` keeps. */
  private rowOf(name: string): string {
    const rows = [...(this.station?.behaviors ?? []), ...this.view.behaviors].find((b) => b.name === name)?.props.find((p) => p.name === "rows")?.exprSrc;
    return rows ? elementOf(this.typeOf(rows)) : "";
  }

  widget(id: string): string | undefined {
    return this.station ? eachWidget(this.station.widgets).find((w) => w.id === id)?.kind : undefined;
  }

  endpoint(api: string, name: string): { params: Var[]; ret: string } | null {
    const e = this.view.apis.find((a) => a.name === api)?.endpoints.find((x) => x.name === name);
    if (!e) return null;
    const src = e.src.replace(/\/\/[^\n]*/g, "");
    const open = src.indexOf("(");
    const params = recordFieldsOf(`{${src.slice(open + 1, src.indexOf(")", open)).replace(/\b(query|header|body|part)\s+(?=\w+\s*:)/g, "")}}`);
    const ret = /->\s*([\w<>?]+)/.exec(src)?.[1] ?? "Unit";
    return { params, ret };
  }

  /** The type of a simple expression, or `""` when it is not plain from the text. */
  typeOf(expr: string): string {
    let e = expr.trim().replace(/^await\s+/, "");
    const alt = /^([\w.]+)\s*\?\?/.exec(e);
    if (alt) return this.typeOf(alt[1]!).replace(/\?$/, "");
    if (/^"/.test(e)) return "String";
    if (/^(true|false)$/.test(e) || /^not\s/.test(e) || /\s(==|!=|<=?|>=?|and|or)\s/.test(e)) return "Bool";
    if (/^-?\d+$/.test(e)) return "Int";
    if (/^-?\d+\.\d+$/.test(e)) return "Float";
    if (/^\d+(ms|s|m|h)/.test(e)) return "Duration";
    const call = /^(\w+)(?:\.(\w+))?\(/.exec(e);
    if (call && call[2]) {
      const ep = this.endpoint(call[1]!, call[2]);
      if (ep) return `Result<${ep.ret}, HttpError>`;
      const ret = this.catalog.behaviors[this.behavior(call[1]!) ?? ""]?.actions[call[2]]?.return_ty ?? "";
      // `RecordStore.find` gives one of its own records.
      return ret === "Row?" ? `${this.rowOf(call[1]!)}?` : ret;
    }
    if (call) return FUNCTIONS.find((f) => f.name === call[1])?.ret ?? "";
    const indexed = /\[[^\]]*\]$/.test(e);
    e = e.replace(/\[[^\]]*\]$/, "");
    if (!/^[\w.]+$/.test(e)) return "";
    const parts = e.split(".");
    let ty: string;
    let rest: string[];
    if (parts.length > 1 && ["local", "global", "config"].includes(parts[0]!)) {
      ty = this.fields(parts[0]!).find((f) => f.name === parts[1])?.typeSrc ?? "";
      rest = parts.slice(2);
    } else {
      const v = this.vars.find((x) => x.name === parts[0]);
      if (!v) {
        const b = this.behavior(parts[0]!);
        if (b && parts.length === 2) return this.catalog.behaviors[b]?.expressions[parts[1]!]?.ty ?? "";
        const w = this.widget(parts[0]!);
        if (w && parts.length === 2) return this.catalog.widgets[w]?.expressions?.[parts[1]!]?.ty ?? "";
        return parts.length === 2 && (enumVariants(this.view, parts[0]!) || parts[0] === "Key") ? parts[0]! : "";
      }
      ty = v.ty;
      rest = parts.slice(1);
    }
    for (const p of rest) ty = this.record(ty).find((f) => f.name === p)?.ty ?? "";
    return indexed ? `${elementOf(ty)}?` : ty;
  }
}

function elementOf(ty: string): string {
  return /^List<([\s\S]+)>\??$/.exec(ty.trim())?.[1] ?? "";
}

function callInsert(name: string, args: number): string {
  return `${name}(${Array.from({ length: args }, () => "…").join(", ")})`;
}

/** What follows a dot. */
function members(s: Scope, base: string, trigger: boolean): Suggestion[] {
  const { view, catalog } = s;
  const out: Suggestion[] = [];
  const put = (label: string, kind: SuggestKind, detail?: string, insert = label, info?: string | null, boost = 0): void => {
    out.push({ label, insert, kind, boost, ...(detail ? { detail } : {}), ...(info ? { info } : {}) });
  };
  if (["local", "global", "config"].includes(base)) {
    for (const f of s.fields(base)) put(f.name, "field", typeWords(f.typeSrc), f.name, f.doc);
    return out;
  }
  if (base === "Key") {
    for (const k of KEYS) put(k, "choice", "key");
    return out;
  }
  const variants = enumVariants(view, base);
  if (variants) {
    for (const v of variants) put(v, "choice", base);
    return out;
  }
  const api = view.apis.find((a) => a.name === base);
  if (api) {
    for (const e of api.endpoints) {
      const d = s.endpoint(base, e.name);
      put(e.name, "api", d ? tr("gives {1}", typeWords(d.ret)) : undefined, requestCall(s, base, e.name), e.doc ?? e.src.split("\n")[0]);
    }
    return out;
  }
  if (trigger && base === "station") return [
    { label: "enter", insert: "enter", kind: "event", detail: tr("the screen opens"), boost: 0 },
    { label: "exit", insert: "exit", kind: "event", detail: tr("the screen closes"), boost: 0 },
  ];
  if (trigger && base === "app") return [
    { label: "start", insert: "start", kind: "event", detail: tr("the app starts"), boost: 0 },
    { label: "error", insert: "error(err)", kind: "event", detail: tr("something goes wrong"), boost: 0 },
  ];
  const kind = s.behavior(base);
  const wkind = kind ? undefined : s.widget(base);
  if (trigger) {
    const triggers = kind ? catalog.behaviors[kind]?.triggers : wkind ? catalog.widgets[wkind]?.triggers : undefined;
    for (const [t, d] of Object.entries(triggers ?? {})) {
      const b = d.binders.map((x) => x.name).join(", ");
      put(t, "event", b ? tr("gives {1}", b) : undefined, b ? `${t}(${b})` : t);
    }
    return out;
  }
  if (kind) {
    const d = catalog.behaviors[kind];
    for (const [a, x] of Object.entries(d?.actions ?? {})) put(a, "action", x.args.map((y) => y.name).join(", ") || undefined, callInsert(a, x.args.filter((y) => !y.optional).length));
    for (const [e, x] of Object.entries(d?.expressions ?? {})) put(e, "field", typeWords(x.ty));
    return out;
  }
  if (wkind) {
    const d = catalog.widgets[wkind];
    for (const [a, x] of Object.entries(d?.actions ?? {})) put(a, "action", x.args.map((y) => y.name).join(", ") || undefined, x.args.length ? `${a}("…")` : `${a}()`);
    for (const [e, x] of Object.entries(d?.expressions ?? {})) put(e, "field", typeWords(x.ty));
  }
  if (labels(s).includes(base)) put("busy", "field", tr("yes or no"), "busy", tr("True while that event is still running."));
  for (const f of s.record(s.typeOf(base))) put(f.name, "field", typeWords(f.ty));
  return out;
}

function labels(s: Scope): string[] {
  return [...(s.station?.events ?? []), ...s.view.events].flatMap((e) => (e.label ? [e.label] : []));
}

/** `scan({ serial: …, line_id: … })`: a call with its request written out. */
function requestCall(s: Scope, api: string, name: string): string {
  const d = s.endpoint(api, name);
  if (!d) return `${name}(…)`;
  const args = d.params.map((p) => {
    const rec = s.record(p.ty);
    return rec.length ? `{ ${rec.map((f) => `${f.name}: …`).join(", ")} }` : "…";
  });
  return `${name}(${args.join(", ")})`;
}

/** The texts a setting takes, such as `"left"` and `"center"` for `align`. */
function listed(prop: { readonly values?: readonly string[] } | undefined): Suggestion[] {
  return (prop?.values ?? []).map((v, i) => ({ label: `"${v}"`, insert: `"${v}"`, kind: "choice", detail: tr("choice"), boost: 50 - i / 100 }));
}

/** Everything that can be a value here; what fits `want` comes first. */
function values(s: Scope, want: string, waits: boolean): Suggestion[] {
  const w = want.replace(/^Expr<(.*)>$/, "$1").trim();
  const bare = w.replace(/\?$/, "");
  const fits = (ty: string): number => {
    if (!bare) return 0;
    const t = ty.trim();
    return t === w || t === bare ? 30 : t.replace(/\?$/, "") === bare || (bare === "Float" && t === "Int") ? 15 : 0;
  };
  const out: Suggestion[] = [];
  const add = (label: string, kind: SuggestKind, boost: number, detail?: string, insert = label, info?: string | null): void => {
    out.push({ label, insert, kind, boost, ...(detail ? { detail } : {}), ...(info ? { info } : {}) });
  };
  if (bare === "Bool") {
    add("true", "choice", 45, tr("yes"));
    add("false", "choice", 45, tr("no"));
  }
  const variants = bare === "Key" ? KEYS : bare ? enumVariants(s.view, bare) : null;
  variants?.forEach((v, i) => add(`${bare}.${v}`, "choice", 45 - i / 100, tr("choice")));
  if (w.endsWith("?")) add("none", "choice", 44, tr("empty"));
  if (bare === "String") add('"…"', "choice", 40, tr("type your own text"), '"…"');
  if (bare.startsWith("List<")) add("[]", "choice", 40, tr("empty list"), "[…]");
  if (bare === "Duration") for (const d of ["1s", "5s", "30s", "1m"]) add(d, "choice", 35, tr("length of time"));
  for (const v of [...s.vars].reverse()) add(v.name, "variable", 25 + fits(v.ty), v.ty ? tr("{1} · from this event", typeWords(v.ty)) : tr("from this event"));
  for (const scope of ["local", "global", "config"] as const) {
    const where = scope === "local" ? tr("this screen") : scope === "global" ? tr("whole app") : tr("setting");
    for (const f of s.fields(scope)) add(`${scope}.${f.name}`, "field", (scope === "local" ? 12 : 6) + fits(f.typeSrc), `${typeWords(f.typeSrc)} · ${where}`, undefined, f.doc);
  }
  for (const b of [...(s.station?.behaviors ?? []), ...s.view.behaviors]) {
    for (const [e, d] of Object.entries(s.catalog.behaviors[b.kind]?.expressions ?? {})) add(`${b.name}.${e}`, "device", fits(d.ty), typeWords(d.ty));
  }
  for (const x of eachWidget(s.station?.widgets ?? [])) {
    if (x.id) for (const [e, d] of Object.entries(s.catalog.widgets[x.kind]?.expressions ?? {})) add(`${x.id}.${e}`, "widget", fits(d.ty), typeWords(d.ty));
  }
  for (const l of labels(s)) add(`${l}.busy`, "event", fits("Bool"), tr("yes or no"), undefined, tr("True while that event is still running."));
  for (const f of FUNCTIONS) {
    // `find` may find nothing; a text field needs a text all the same.
    const instead = f.ret === `${w}?` ? FALLBACK[w] : undefined;
    add(`${f.name}()`, "function", -5 + (f.ret ? fits(f.ret) / 3 : 0), f.ret ? typeWords(f.ret) : tr("number"), `${f.name}(${f.args})${instead ? ` ?? ${instead}` : ""}`, f.info);
  }
  if (!variants) for (const e of s.view.enums) add(e.name, "type", -8, tr("choices"), `${e.name}.`);
  add("if … then … else …", "block", -10, tr("one value or another"), "if … then … else …");
  if (waits) {
    for (const a of s.view.apis) for (const e of a.endpoints) add(`await ${a.name}.${e.name}`, "api", 5, tr("ask the server"), `await ${a.name}.${requestCall(s, a.name, e.name)}`);
  }
  return out;
}

function triggers(s: Scope): Suggestion[] {
  const out: Suggestion[] = [];
  const add = (insert: string, detail: string, boost: number, kind: SuggestKind = "event"): void => void out.push({ label: insert, insert, kind, detail, boost });
  if (s.station) {
    add("station.enter", tr("the screen opens"), 10);
    add("station.exit", tr("the screen closes"), 9);
    for (const w of eachWidget(s.station.widgets)) {
      if (!w.id) continue;
      for (const [t, d] of Object.entries(s.catalog.widgets[w.kind]?.triggers ?? {})) add(d.binders.length ? `${w.id}.${t}(${d.binders.map((b) => b.name).join(", ")})` : `${w.id}.${t}`, widgetInfo(w.kind).label, 20, "widget");
    }
  } else {
    add("app.start", tr("the app starts"), 10);
    add("app.error(err)", tr("something goes wrong"), 9);
  }
  for (const b of s.station ? s.station.behaviors : s.view.behaviors) {
    for (const [t, d] of Object.entries(s.catalog.behaviors[b.kind]?.triggers ?? {})) add(d.binders.length ? `${b.name}.${t}(${d.binders.map((x) => x.name).join(", ")})` : `${b.name}.${t}`, nameWords(b.kind), 15, "device");
  }
  for (const scope of ["local", "global"]) for (const f of s.fields(scope)) add(`change ${scope}.${f.name}(old, new)`, tr("the value changes"), 0, "field");
  return out;
}

function places(s: Scope): Suggestion[] {
  return (["local", "global"] as const).flatMap((scope) =>
    s.fields(scope)
      .filter((f) => scope === "local" || !f.writableBy || f.writableBy.includes(s.station?.name ?? "@app"))
      .map((f) => ({ label: `${scope}.${f.name}`, insert: `${scope}.${f.name}`, kind: "field" as const, detail: typeWords(f.typeSrc), boost: scope === "local" ? 5 : 0, ...(f.doc ? { info: f.doc } : {}) })),
  );
}

function statements(s: Scope): Suggestion[] {
  const b = (label: string, insert: string, detail: string, boost: number, kind: SuggestKind = "block"): Suggestion => ({ label, insert, detail, boost, kind });
  const out: Suggestion[] = [
    b("set", "set … = …", tr("change a value"), 30, "keyword"),
    b("reset", "reset …", tr("back to its first value"), 24, "keyword"),
    b("goto", "goto …", tr("open another screen"), 26, "keyword"),
    b("when", "when … {\n  …\n}", tr("only if something is true"), 28),
    b("when … else", "when … {\n  …\n} else {\n  …\n}", tr("one thing or the other"), 22),
    b("let", "let … = …", tr("name a value for later"), 18, "keyword"),
    b("wait", "wait 1s", tr("pause"), 15, "keyword"),
    b("stop", "stop", tr("end this event here"), 14, "keyword"),
    b("for", "for item in … {\n  …\n}", tr("do it for each item"), 10),
    b("match", "match … {\n  … => …\n}", tr("one row per choice"), 9),
    b('toast.info("…")', 'toast.info("…")', tr("show a message"), 20, "action"),
    b('toast.success("…")', 'toast.success("…")', tr("show a green message"), 19, "action"),
    b('toast.error("…")', 'toast.error("…")', tr("show a red message"), 18, "action"),
    ...alertChoices().map((c, i) => b(/alert\.\w+/.exec(c.src)![0], c.src.replaceAll("{}", "…"), c.label[0]!.toLowerCase() + c.label.slice(1), 17 - i, "action")),
    b('log.info("…")', 'log.info("…")', tr("write to the log"), 8, "action"),
  ];
  for (const c of BUILTIN_ENUMS["Cue"]!) out.push(b(`audio.play(Cue.${c})`, `audio.play(Cue.${c})`, tr("play a sound"), 12, "action"));
  for (const p of places(s)) out.push({ ...p, label: `set ${p.label}`, insert: `set ${p.label} = …`, boost: 16 });
  for (const st of s.view.stations) if (st.name !== s.station?.name) out.push(b(`goto ${st.name}`, `goto ${st.name}`, tr("open that screen"), 13, "screen"));
  for (const x of [...(s.station?.behaviors ?? []), ...s.view.behaviors]) {
    for (const [a, d] of Object.entries(s.catalog.behaviors[x.kind]?.actions ?? {})) {
      const call = `${x.name}.${callInsert(a, d.args.length)}`;
      out.push(b(`${x.name}.${a}`, d.async && d.return_ty.startsWith("Result") ? `match await ${call} {\n  Ok(r) => …\n  Err(e) => toast.error(e.message)\n}` : `${d.async ? "await " : ""}${call}`, nameWords(x.kind), 11, "device"));
    }
  }
  for (const x of eachWidget(s.station?.widgets ?? [])) {
    if (x.id) for (const [a, d] of Object.entries(s.catalog.widgets[x.kind]?.actions ?? {})) out.push(b(`${x.id}.${a}`, `${x.id}.${a}(${d.args.length ? '"…"' : ""})`, widgetInfo(x.kind).label, 11, "widget"));
  }
  for (const a of s.view.apis) for (const e of a.endpoints) {
    out.push({ ...b(`match await ${a.name}.${e.name}`, `match await ${a.name}.${requestCall(s, a.name, e.name)} {\n  Ok(r) => …\n  Err(e) => toast.error(e.message)\n}`, tr("ask the server"), 17, "api"), ...(e.doc ? { info: e.doc } : {}) });
  }
  return out;
}

function patterns(s: Scope, subject: string): Suggestion[] {
  const p = (label: string, detail: string, boost: number): Suggestion => ({ label, insert: `${label} => …`, kind: "choice", detail, boost });
  const ask = alertCall(subject);
  if (ask?.action === "ask") return [...(alertButtons(ask) ?? []).map((x, i) => p(x, tr("this button is pressed"), 30 - i)), p("_", tr("any other button"), 5)];
  if (ask?.action === "choose") return [p("Some(choice)", tr("one is chosen"), 30), p("None", tr("it is closed without a choice"), 25)];
  const ty = s.typeOf(subject);
  const out: Suggestion[] = [];
  if (ty.startsWith("Result<")) {
    out.push(p("Ok(r)", tr("it worked"), 30), p("Err(e)", tr("it failed"), 25));
    if (/HttpError>$/.test(ty)) for (const [src, d] of HTTP_ERRORS) out.push(p(src, tr(d), 20));
    if (/SaveOutcome/.test(ty)) out.push(p("Ok(Saved(name))", tr("it was saved"), 31), p("Ok(Cancelled)", tr("cancelled"), 30));
  } else if (ty.endsWith("?")) out.push(p("Some(x)", tr("there is a value"), 30), p("None", tr("it is empty"), 25));
  else {
    const vs = ty === "Key" ? KEYS : enumVariants(s.view, ty);
    vs?.forEach((v, i) => out.push(p(`${ty}.${v}`, tr("choice"), 30 - i / 100)));
    if (ty === "Bool") out.push(p("true", tr("yes"), 30), p("false", tr("no"), 29));
  }
  out.push(p("_", tr("anything else"), 5));
  return out;
}

function typeNames(s: Scope): Suggestion[] {
  return [
    ...BASIC_TYPES.map(([n, d], i): Suggestion => ({ label: n, insert: n === "List" ? "List<…>" : n, kind: "type", detail: tr(d), boost: 20 - i })),
    ...s.view.enums.map((e): Suggestion => ({ label: e.name, insert: e.name, kind: "type", detail: tr("choices"), boost: 5 })),
    ...s.view.types.map((t): Suggestion => ({ label: t.name, insert: t.name, kind: "type", detail: tr("record"), boost: 4 })),
  ];
}

function blocks(list: readonly [string, string, string][]): Suggestion[] {
  return list.map(([label, insert, detail], i) => ({ label, insert, detail: tr(detail), kind: "block", boost: 20 - i }));
}

const TOP_BLOCKS: readonly [string, string, string][] = [
  ["station", 'station … {\n  title = "…"\n\n  layout {\n    Grid(cols: 12, gap: 16, padding: 24) {\n      Heading(text: "…", span: 12)\n    }\n  }\n}', "a new screen"],
  ["global", "global {\n  …: String = \"\"\n}", "values every screen shares"],
  ["config", "config {\n  …: String\n}", "settings each PC provides"],
  ["type", "type … = {\n  …: String,\n}", "a kind of record"],
  ["enum", "enum … { …, … }", "a list of choices"],
  ["api", "api … {\n  base_url = config.…\n  timeout = 5s\n\n  GET …() \"/…\" -> String\n}", "a server to ask"],
  ["behaviors", "behaviors {\n  …\n}", "devices and timers for the whole app"],
  ["events", "events {\n  …\n}", "what happens in the whole app"],
];
listTexts(TOP_BLOCKS.map(([, , words]) => words));
const STATION_BLOCKS: readonly [string, string, string][] = [
  ["title", 'title = "…"', "the name on screen"],
  ["local", "local {\n  …: String = \"\"\n}", "this screen's values"],
  ["layout", "layout {\n  …\n}", "what is on the screen"],
  ["events", "events {\n  …\n}", "what happens when"],
  ["behaviors", "behaviors {\n  …\n}", "devices and timers"],
];
listTexts(STATION_BLOCKS.map(([, , words]) => words));

function settings(props: Readonly<Record<string, { ty: string; required: boolean; doc?: string; values?: readonly string[] }>>, used: string): Suggestion[] {
  return Object.entries(props)
    .filter(([n]) => !new RegExp(`\\b${n}\\s*:`).test(used))
    .map(([n, d]) => ({ label: n, insert: `${n}: …`, kind: "setting", detail: typeWords(d.ty), boost: d.required ? 20 : 0, ...(d.doc ? { info: tr(d.doc) } : {}) }));
}

/** Text of the innermost bracket so far: the settings already written there. */
function inside(s: Scope): string {
  const last = s.stack[s.stack.length - 1]!;
  let from = last.seg;
  let depth = 0;
  for (let i = s.pos - 1; i >= 0; i--) {
    const c = s.text[i]!;
    if (")]}".includes(c)) depth++;
    else if ("([{".includes(c) && depth-- === 0) {
      from = i + 1;
      break;
    }
  }
  return s.text.slice(from, s.pos);
}

function propsOf(s: Scope, head: string): Readonly<Record<string, { ty: string; required: boolean; doc?: string; values?: readonly string[] }>> | null {
  const widget = /^(\w+)(?:#\w*)?$/.exec(head)?.[1];
  if (widget && s.catalog.widgets[widget]) return { ...s.catalog.widgets[widget].props, ...s.catalog.common_widget_props };
  const behavior = /^(\w+)\s+\w+$/.exec(head)?.[1];
  return behavior && s.catalog.behaviors[behavior] ? s.catalog.behaviors[behavior].props : null;
}

/** The type wanted by the open bracket `at` (a setting, an argument), if the text says. */
function wanted(s: Scope, at: number): string {
  const f = s.stack[at]!;
  const outer = s.stack[at - 1];
  const arg = /(\w+)\.(\w+)$/.exec(f.head);
  if (f.open === "(" && arg) {
    const n = splitTop(s.text.slice(0, f.seg).slice(s.text.lastIndexOf(f.head, f.seg) + f.head.length + 1)).length;
    const ep = s.endpoint(arg[1]!, arg[2]!);
    if (ep) return ep.params[Math.max(0, f.seg === s.pos || n === 0 ? 0 : n)]?.ty ?? ep.params[0]?.ty ?? "";
    const act = s.catalog.behaviors[s.behavior(arg[1]!) ?? ""]?.actions[arg[2]!];
    return act?.args[n]?.ty ?? act?.args[0]?.ty ?? "";
  }
  const key = /^(\w+)\s*:$/.exec(f.head)?.[1];
  if (key && outer) {
    const props = propsOf(s, outer.head);
    const ty = props?.[key]?.ty ?? "";
    return f.open === "[" ? elementOf(ty) : ty;
  }
  if (f.open === "{" && f.head === "" && outer) return wanted(s, at - 1);
  return "";
}

/** Suggestions for a value after `key:` / `=` and the like. */
function forValue(s: Scope, seg: string, waits: boolean): Suggestion[] {
  const cmp = /([\w.]+)\s*(==|!=|<=?|>=?)\s*\w*$/.exec(seg);
  if (cmp) return values(s, s.typeOf(cmp[1]!), false);
  return values(s, "", waits);
}

/**
 * What can be written at `pos` of `text`, or `null` when there is nothing to offer (plain text,
 * a comment, a new name).
 */
export function suggestAt(
  view: ViewModel,
  text: string,
  pos: number,
  catalog: DescriptorCatalog = BUILTIN_DESCRIPTORS,
): SuggestResult | null {
  const lookup = (fs: readonly Frame[], e: string): string => new Scope(view, text, 0, fs, catalog).typeOf(e);
  const stack = frames(text, pos, lookup);
  if (!stack) return null;
  const top = stack[stack.length - 1]!;
  if (top.open === "text") return null;
  const s = new Scope(view, text, pos, stack, catalog);
  const before = text.slice(top.seg, pos);
  const word = /\w*$/.exec(before)![0];
  const from = pos - word.length;
  const lead = before.slice(0, before.length - word.length).trimStart();
  const result = (items: Suggestion[]): SuggestResult | null => (items.length ? { from, to: pos, items } : null);
  if (/^\d/.test(word)) return null;

  // After a dot: the members of what stands before it.
  const dot = /([A-Za-z_][\w]*(?:\.\w+|\[[^\]]*\])*)\.$/.exec(lead);
  const inEvents = top.open === "{" && /^events$/.test(top.head);
  const onLine = /^on\s/.test(lead) && !/\swhen\s/.test(lead);
  if (dot) return result(members(s, dot[1]!, inEvents && onLine));
  if (/\.$/.test(lead)) return null;

  const start = lead.trim() === "";
  const h = top.head;

  if (top.open === "{") {
    if (stack.length === 1) return start ? result(blocks(TOP_BLOCKS)) : /[:<]\s*$/.test(lead) ? result(typeNames(s)) : /\bstart\s+$/.test(lead) ? result(screens(s, null)) : null;
    if (/^station\s+\w+$/.test(h)) return start ? result(blocks(STATION_BLOCKS)) : /=\s*$/.test(lead) ? result(values(s, "String", false)) : null;
    if (/^(local|global|config)$/.test(h) || /^type\b/.test(h)) {
      const init = /:\s*([\w<>?]+)\s*=\s*/.exec(lead);
      if (init) return result(values(s, init[1]!, false));
      return /[:<]\s*(\w+<)?$/.test(lead) ? result(typeNames(s)) : null;
    }
    if (/^enum\b/.test(h)) return null;
    if (/^api\b/.test(h)) {
      if (start) return result(blocks([
        ["GET", 'GET …() "/…" -> …', tr("read from the server")], ["POST", 'POST …(req: …) "/…" -> …', tr("send to the server")],
        ["base_url", "base_url = config.…", tr("where the server is")], ["timeout", "timeout = 5s", tr("how long to wait")], ["auth", 'auth = profile("…")', tr("how to sign in")],
      ]));
      return /(->|[:<])\s*$/.test(lead) ? result(typeNames(s)) : /=\s*$/.test(lead) ? result(values(s, "", false)) : null;
    }
    if (/^(GET|POST|PUT|PATCH|DELETE)\s/.test(h)) {
      return start ? result(blocks([
        ["timeout", "timeout = 5s", tr("how long to wait")],
        ["ok_when", 'ok_when = { field: "…", text: "…" }', tr("the text of the answer that says it worked")],
        ["omit_none", "omit_none = true", tr("leave out empty fields")],
      ])) : null;
    }
    if (h === "behaviors") {
      if (!start) return null;
      const scope = s.station ? "station" : "app";
      return result(Object.values(catalog.behaviors).filter((b) => b.scopes.includes(scope) && !b.singleton).map((b) => ({ label: b.kind, insert: `${b.kind} … { … }`, kind: "device", detail: b.noun?.word ?? "device", boost: 0 })));
    }
    if (inEvents) {
      if (start) return result([{ label: "on", insert: "on … {\n  …\n}", kind: "block", detail: tr("when something happens"), boost: 10 }, ...triggers(s).map((t) => ({ ...t, insert: `on ${t.insert} {\n  …\n}` }))]);
      if (/^on\s+$/.test(lead)) return result(triggers(s));
      if (/^on\s+change\s+$/.test(lead)) return result(places(s));
      if (/\bwhen\s|,\s*$/.test(lead)) return result(forValue(s, before, false));
      return result(["when", "as", "drop_if_busy", "cancel_previous", "queue"].map((k, i) => ({ label: k, insert: k === "when" ? "when … " : k === "as" ? "as … " : k, kind: "keyword", detail: [tr("only if"), tr("give it a name"), tr("ignore new ones while busy"), tr("start over"), tr("one after another")][i]!, boost: 10 - i })));
    }
    const props = propsOf(s, h);
    if (props) {
      const key = /^(\w+)\s*:/.exec(lead)?.[1];
      return key ? result([...listed(props[key]), ...values(s, props[key]?.ty ?? "", false)]) : result(settings(props, inside(s)));
    }
    // A record: `{ serial: …, line_id: … }`.
    if (h === "" || /:$/.test(h)) {
      const rec = s.record(wanted(s, stack.length - 1));
      const key = /^(\w+)\s*:/.exec(lead)?.[1];
      if (key) return result(values(s, rec.find((f) => f.name === key)?.ty ?? "", false));
      const used = inside(s);
      return result(rec.filter((f) => !new RegExp(`\\b${f.name}\\s*:`).test(used)).map((f, i) => ({ label: f.name, insert: `${f.name}: …`, kind: "setting", detail: typeWords(f.ty), boost: 20 - i })));
    }
    const container = /^(\w+)(?:#\w+)?\s*(?:\([\s\S]*\))?$/.exec(h)?.[1];
    if (h === "layout" || (container && catalog.widgets[container] && !KNOWN_HEAD.test(h))) {
      if (!start) return null;
      return result(Object.values(catalog.widgets).map((w) => ({ label: w.kind, insert: `${w.kind}(…)`, kind: "widget", detail: widgetInfo(w.kind).label, info: `${widgetInfo(w.kind).blurb}.`, boost: widgetInfo(w.kind).common ? 10 : 0 })));
    }
    const subject = /(?:^|\s)match\s+([\s\S]+)$/.exec(h)?.[1];
    if (subject && !/=>/.test(lead)) return start ? result(patterns(s, subject)) : null;
    // A statement: in an event, a `when`, an arm or a loop.
    const stmt = lead.replace(/^[\s\S]*?=>\s*/, "");
    if (stmt.trim() === "") return result(statements(s));
    if (/^goto\s+$/.test(stmt)) return result(screens(s, s.station?.name ?? null));
    if (/^(set|reset)\s+$/.test(stmt)) return result(places(s));
    const target = /^(?:set\s+)?([\w.]+)\s*[+-]?=\s*/.exec(stmt);
    if (target) return result(values(s, s.typeOf(target[1]!), true));
    if (/^await\s+$/.test(stmt) || /\bawait\s+$/.test(stmt)) return result(values(s, "", true).filter((x) => x.kind === "api").map((x) => ({ ...x, label: x.label.slice(6), insert: x.insert.slice(6) })));
    if (/^wait\s+$/.test(stmt)) return result(values(s, "Duration", false));
    if (/^for\s+\w+\s+$/.test(stmt)) return result([{ label: "in", insert: "in ", kind: "keyword", boost: 1 }]);
    if (/^(when|else\s+when|match|let\s+\w+\s*=|for\s+\w+\s+in)\s/.test(stmt)) return result(forValue(s, before, /^(match|let)/.test(stmt)));
    return null;
  }

  // Inside ( ), [ ] or a `{…}` in a text.
  if (top.open === "(") {
    const props = propsOf(s, h);
    if (props) {
      const key = /^(\w+)\s*:/.exec(lead)?.[1];
      if (!key) return result(settings(props, inside(s)));
      if (props[key]?.ty && s.catalog.widgets[h.split("#")[0]!]?.props[key] && key === "bind") return result(places(s));
      return result(/(==|!=|[<>]=?)\s*$/.test(lead) ? forValue(s, before, false) : [...listed(props[key]), ...values(s, props[key]?.ty ?? "", false)]);
    }
    if (/^on\s/.test(h)) return null;
  }
  const want = top.open === "${" ? "" : wanted(s, stack.length - 1);
  if (/(==|!=|[<>]=?)\s*$/.test(lead)) return result(forValue(s, before, false));
  const rec = s.record(want);
  if (rec.length && top.open === "(" && start) {
    return result([{ label: "{ … }", insert: `{ ${rec.map((f) => `${f.name}: …`).join(", ")} }`, kind: "block", detail: typeWords(want), boost: 50 }, ...values(s, want, false)]);
  }
  return result(values(s, want, false));
}

function screens(s: Scope, but: string | null): Suggestion[] {
  return s.view.stations.filter((x) => x.name !== but).map((x) => ({ label: x.name, insert: x.name, kind: "screen", detail: tr("screen"), boost: 0, ...(x.doc ? { info: x.doc } : {}) }));
}

/** Where a small field's text belongs in the file. */
export interface FieldPlace {
  /** The file up to the place, ending where the field's text would start. */
  readonly before: string;
}

/** The names and types known at a place, for the fill-in forms (A-47). */
export interface PlaceScope {
  readonly station: StationView | null;
  /** Values that exist only here: what the trigger gives, `let` names, an answer's name. */
  readonly vars: readonly { readonly name: string; readonly ty: string }[];
  typeOf(expr: string): string;
  /** Fields of a record type. */
  record(ty: string): readonly { readonly name: string; readonly ty: string }[];
  /** State fields this screen may change. */
  places(): readonly { readonly src: string; readonly ty: string }[];
  /** Parameters and answer of an API endpoint. */
  endpoint(api: string, name: string): { readonly params: readonly { readonly name: string; readonly ty: string }[]; readonly ret: string } | null;
}

export function scopeAt(view: ViewModel, place: FieldPlace, catalog: DescriptorCatalog = BUILTIN_DESCRIPTORS): PlaceScope {
  const pos = place.before.length;
  const lookup = (fs: readonly Frame[], e: string): string => new Scope(view, place.before, 0, fs, catalog).typeOf(e);
  const s = new Scope(view, place.before, pos, frames(place.before, pos, lookup) ?? [{ open: "{", head: "", seg: 0, lets: [] }], catalog);
  return {
    station: s.station,
    vars: s.vars,
    typeOf: (e) => s.typeOf(e),
    record: (t) => s.record(t),
    places: () => places(s).map((p) => ({ src: p.insert, ty: s.typeOf(p.insert) })),
    endpoint: (a, n) => s.endpoint(a, n),
  };
}

/** The place inside the block of an event, branch, arm or loop (`span` of its node). */
export function insideBlock(text: string, span: { readonly from: number; readonly to: number }, armPattern?: string | null): FieldPlace {
  const src = text.slice(span.from, span.to);
  if (src.trimEnd().endsWith("}") && (armPattern == null || /=>\s*\{/.test(src))) return { before: `${text.slice(0, span.from + src.lastIndexOf("}"))}\n` };
  // An arm written on one line (`Err(_) => stop`): as if its block were open.
  return { before: `${text.slice(0, span.from)}${armPattern ?? ""} => {\n` };
}

/** The blocks `place` is inside (`station Login`, `events`, `on sign_in.click`, …), to tell whether it is still the same place after an edit. */
export function blocksAt(place: FieldPlace): string {
  return (frames(place.before, place.before.length, () => "") ?? []).map((f) => f.head).join("\n");
}

/** Suggestions for a value of type `ty` at `place`, for a form's blank holding `draft`. */
export function suggestValue(view: ViewModel, place: FieldPlace, ty: string, draft: string, at: number): SuggestResult | null {
  const plain = suggestIn(view, { before: `${place.before}when ` }, draft, at);
  if (!plain || /[^\w]/.test(draft.slice(0, at).trim())) return plain;
  const pos = place.before.length;
  const lookup = (fs: readonly Frame[], e: string): string => new Scope(view, place.before, 0, fs, BUILTIN_DESCRIPTORS).typeOf(e);
  const s = new Scope(view, place.before, pos, frames(place.before, pos, lookup) ?? [], BUILTIN_DESCRIPTORS);
  return { ...plain, items: values(s, ty, false) };
}

/** Suggestions for a small field holding `draft`, with the cursor at `at`, as if written at `place`. */
export function suggestIn(view: ViewModel, place: FieldPlace, draft: string, at: number): SuggestResult | null {
  const base = place.before.length;
  const r = suggestAt(view, place.before + draft, base + at);
  if (!r || r.from < base) return r && r.from < base ? { ...r, from: 0, to: at } : r;
  return { ...r, from: r.from - base, to: r.to - base };
}

// ---- matching -----------------------------------------------------------------------------

/** How well `query` finds `label`: higher is better, `-1` for no match. */
export function matchScore(label: string, query: string): number {
  if (!query) return 0;
  const l = label.toLowerCase();
  const q = query.toLowerCase();
  if (l === q) return 120;
  if (l.startsWith(q)) return 100;
  const at = l.indexOf(q);
  if (at > 0) return /[^a-z0-9]/.test(l[at - 1]!) ? 80 : 50;
  let i = 0;
  for (const c of l) if (c === q[i]) i++;
  return i === q.length ? 15 : -1;
}

/** The suggestions that match the word being typed, best first. */
export function rankSuggestions(items: readonly Suggestion[], query: string, max = 50): Suggestion[] {
  return items
    .map((s, i) => ({ s, i, score: matchScore(s.label, query) }))
    .filter((x) => x.score >= 0)
    .sort((a, b) => b.score - a.score || b.s.boost - a.s.boost || a.i - b.i)
    .slice(0, max)
    .map((x) => x.s);
}

/** Words of three letters or more already in the text, most used first (as plain editors do). */
export function documentWords(text: string, skip: ReadonlySet<string>, at: number): string[] {
  const count = new Map<string, number>();
  for (const m of text.matchAll(/[A-Za-z_]\w{2,}/g)) {
    if (m.index <= at && at <= m.index + m[0].length) continue;
    if (!skip.has(m[0])) count.set(m[0], (count.get(m[0]) ?? 0) + 1);
  }
  return [...count].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([w]) => w);
}

// ---- used before --------------------------------------------------------------------------

/** A condition or action already written somewhere in the app. */
export interface UsedBefore {
  readonly src: string;
  /** The engine's words, for conditions. */
  readonly words?: string;
}

/** Names a source starts from, outside quotes (`global.line_id is Some(line)` → `global.line_id`). */
function roots(src: string): string[] {
  const bare = src.replace(/"(?:[^"\\]|\\.)*"/g, (q) => [...q.matchAll(/(?<!\{)\{([^{}]+)\}/g)].map((m) => ` ${m[1]} `).join(" "));
  return [...bare.matchAll(/(?<![\w.])([A-Za-z_][\w.]*)(?!\s*:)/g)].map((m) => m[1]!);
}

const WORDS = new Set(["set", "reset", "goto", "stop", "wait", "await", "and", "or", "not", "is", "Some", "none", "true", "false", "if", "then", "else", "toast", "audio", "alert", "log", "let", "Key"]);

/**
 * Conditions or actions the author wrote before that also make sense on this screen, most used
 * first. `names` are the values this event has (`code`, `key`).
 */
export function usedBefore(view: ViewModel, station: StationView | null, what: "condition" | "action", names: readonly string[] = []): UsedBefore[] {
  const seen = new Map<string, { n: number; words?: string }>();
  const note = (src: string, words?: string): void => {
    const e = seen.get(src);
    if (e) e.n++;
    else seen.set(src, { n: 1, ...(words ? { words } : {}) });
  };
  const conds = (src: string | null | undefined, words: readonly string[] | undefined): void => {
    const parts = splitTop(src ?? "");
    parts.forEach((c, i) => note(c, words?.length === parts.length ? words[i] : undefined));
  };
  const walk = (body: readonly StmtView[]): void => {
    for (const st of body) {
      if (what === "action" && st.src && st.kind !== "let") note(st.src);
      for (const b of st.branches ?? []) {
        if (what === "condition") conds(b.condSrc, b.condWords);
        walk(b.body);
      }
      for (const a of st.arms ?? []) walk(a.body);
      if (st.body) walk(st.body);
    }
  };
  for (const ev of [...view.events, ...view.stations.flatMap((x) => x.events)]) {
    if (what === "condition") conds(ev.guardSrc, ev.guardWords);
    walk(ev.body);
  }
  const known = (n: string): boolean => {
    const [a, b] = n.split(".") as [string, string | undefined];
    if (a === "local") return station?.locals.some((f) => f.name === b) ?? false;
    if (a === "global") return view.globals.some((f) => f.name === b);
    if (a === "config") return view.config.some((f) => f.name === b);
    return (
      WORDS.has(a) || names.includes(a) || FUNCTIONS.some((f) => f.name === a) || a in BUILTIN_ENUMS ||
      view.enums.some((e) => e.name === a) || view.apis.some((x) => x.name === a) || view.stations.some((x) => x.name === a && a !== station?.name) ||
      [...(station?.behaviors ?? []), ...view.behaviors].some((x) => x.name === a)
    );
  };
  return [...seen]
    .filter(([src]) => !src.includes("\n") && !/\bis Some\(/.test(src) && roots(src).every(known))
    .sort((a, b) => b[1].n - a[1].n)
    .map(([src, e]) => ({ src, ...(e.words ? { words: e.words } : {}) }));
}
