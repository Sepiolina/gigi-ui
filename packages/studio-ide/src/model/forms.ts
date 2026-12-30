/**
 * Fill-in-the-blank forms for the Event Sheet (A-47): a simple action or condition as a sentence
 * with a control for each blank, so adding or changing one needs no code. The source text stays
 * the one truth: a form is read from it ({@link formFor}) and writes it back ({@link Form.with}).
 * Anything a form cannot show in full stays code. Pure: no DOM.
 */
import { texts, tr } from "../i18n/index.js";
import { BUILTIN_DESCRIPTORS, type DescriptorCatalog } from "@gembarq/ir-types";
import type { StationView, ViewModel } from "@gembarq/ir-types/edit";
import { alertForm } from "./alerts.js";
import { BUILTIN_ENUMS, FILE_WORDS, LET, condSubjects, enumVariants, hideableWidgets, nameWords, nounWords, partKind, widgetInfo, type CondSubject, type PickItem } from "./catalog.js";
import type { PlaceScope } from "./complete.js";
import { patternFromSource } from "./patterns.js";
import { plainWords, wordsProp } from "./starters.js";

/** An empty blank in a source. */
export const BLANK = "…";

export interface FormOption {
  readonly src: string;
  readonly label: string;
  readonly group?: string;
}

export type FormPart =
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "choice"; readonly id: string; readonly label: string; readonly options: readonly FormOption[]; readonly src: string }
  | { readonly kind: "value"; readonly id: string; readonly label: string; readonly ty: string; readonly src: string; /** Only plain words fit here: no values, no new field. */ readonly fixed?: boolean; /** Shown in the empty field. */ readonly hint?: string };

export interface Form {
  readonly parts: readonly FormPart[];
  /** The source with one blank changed (others are cleared when they no longer fit). */
  with(id: string, src: string): string;
}

const text = (t: string): FormPart => ({ kind: "text", text: t });
const choice = (id: string, label: string, options: readonly FormOption[], src: string): FormPart => ({ kind: "choice", id, label, options, src });
const value = (id: string, label: string, ty: string, src: string): FormPart => ({ kind: "value", id, label, ty, src });

/** Splits call arguments on top-level commas, keeping empty blanks. */
export function splitArgs(src: string): string[] {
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
    else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (c === "," && depth === 0) {
      out.push(src.slice(from, i).trim());
      from = i + 1;
    }
  }
  const last = src.slice(from).trim();
  if (last || out.length) out.push(last);
  return out;
}

/** `and`, `or` or a comma outside quotes and brackets: more than one condition. */
function compound(src: string): boolean {
  const bare = src.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/\([^()]*\)/g, "()");
  return /\b(and|or|is)\b|,/.test(bare);
}

function placeLabel(src: string): string {
  const [scope, name] = src.split(".") as [string, string];
  return scope === "global" ? tr("{1} (whole app)", nameWords(name)) : nameWords(name);
}

const TOAST: readonly FormOption[] = texts(["label"], [
  { src: "info", label: "a message" }, { src: "success", label: "good news" }, { src: "warn", label: "a warning" }, { src: "error", label: "a problem" },
]);
const LOG: readonly FormOption[] = texts(["label"], [
  { src: "info", label: "a line" }, { src: "warn", label: "a warning" }, { src: "error", label: "an error" }, { src: "debug", label: "a detail" },
]);
/** What a banner says, and how (A-82). */
const BANNER: readonly FormOption[] = texts(["label"], [
  { src: "info", label: "a message" }, { src: "ok", label: "good news" }, { src: "warn", label: "a warning" }, { src: "fail", label: "a problem" },
]);
const SET_OPS: readonly FormOption[] = texts(["label"], [{ src: "=", label: "to" }, { src: "+=", label: "up by" }, { src: "-=", label: "down by" }]);
const VISIBILITY_OPS: readonly FormOption[] = texts(["label"], [
  { src: "hide", label: "Hide" },
  { src: "show", label: "Show" },
  { src: "toggle", label: "Show or hide" },
]);

/** Options for the Show / Hide / Toggle widget picker, grouped into Buttons then Other widgets. */
export function widgetVisibilityOptions(station: StationView | null, allowUnnamed: boolean, catalog: DescriptorCatalog = BUILTIN_DESCRIPTORS): FormOption[] {
  const widgets = hideableWidgets(station, catalog);
  const buttons: FormOption[] = [];
  const others: FormOption[] = [];
  for (const w of widgets) {
    if (!w.id && !allowUnnamed) continue;
    const src = w.id ?? `@pick:${w.node.path}`;
    const base = w.id ? nounWords(w.id, w.kind, catalog) : tr(widgetInfo(w.kind).label);
    const wp = wordsProp(w.kind);
    const textSrc = wp ? w.props.find((p) => p.name === wp)?.exprSrc : undefined;
    const words = textSrc ? plainWords(textSrc) : null;
    const showWords = words && (!w.id || words.toLowerCase() !== nameWords(w.id).toLowerCase());
    const startsHidden = w.props.find((p) => p.name === "visible")?.exprSrc?.trim() === "false";
    const label = `${base}${showWords ? ` (${words})` : ""}${startsHidden ? ` (${tr("starts hidden")})` : ""}`;
    const entry: FormOption = { src, label, group: w.kind === "Button" ? tr("Buttons") : tr("Other widgets") };
    if (w.kind === "Button") buttons.push(entry);
    else others.push(entry);
  }
  return [...buttons, ...others];
}

function actionForm(view: ViewModel, scope: PlaceScope, src: string, catalog: DescriptorCatalog, allowUnnamed: boolean): Form | null {
  const s = src.trim();
  let m: RegExpExecArray | null;
  if (/\bawait\s+alert\./.test(s.split("\n")[0]!)) return alertForm(s);
  if ((m = /^([\w…]+|@pick:[^\s.]+)\.(show|hide|toggle)\(\s*\)$/.exec(s))) {
    const [, target, verb] = m as unknown as [string, string, string];
    const opts = widgetVisibilityOptions(scope.station, allowUnnamed, catalog);
    if (opts.length === 0 || (target !== BLANK && !opts.some((o) => o.src === target))) return null;
    const chosen = target === BLANK ? opts[0]!.src : target;
    return {
      parts: [
        choice("verb", tr("What to do"), VISIBILITY_OPS, verb),
        choice("target", tr("Which widget"), opts, chosen),
      ],
      with: (id, x) => (id === "verb" ? `${chosen}.${x}()` : `${x}.${verb}()`),
    };
  }
  if ((m = /^set\s+([\w.]+)\s*(=|\+=|-=)\s*([\s\S]+)$/.exec(s))) {
    const [, place, op, v] = m as unknown as [string, string, string, string];
    const all = scope.places();
    const ty = all.find((p) => p.src === place)?.ty;
    if (ty === undefined) return null;
    const num = ty === "Int" || ty === "Float";
    if (op !== "=" && !num) return null;
    return {
      parts: [
        text(tr("Set")),
        choice("place", tr("What to set"), all.map((p) => ({ src: p.src, label: placeLabel(p.src), group: p.src.startsWith("local.") ? tr("This screen") : tr("Whole app") })), place),
        num ? choice("op", tr("How"), SET_OPS, op) : text(tr("to")),
        value("value", tr("New value"), ty, v),
      ],
      with: (id, x) => {
        if (id === "place") {
          const same = all.find((p) => p.src === x)?.ty === ty;
          return `set ${x} ${same ? op : "="} ${same ? v : BLANK}`;
        }
        return id === "op" ? `set ${place} ${x} ${v}` : `set ${place} ${op} ${x}`;
      },
    };
  }
  if ((m = /^reset\s+([\w.]+)$/.exec(s))) {
    const place = m[1]!;
    const all = scope.places();
    if (!all.some((p) => p.src === place)) return null;
    return { parts: [text(tr("Put")), choice("place", tr("What to reset"), all.map((p) => ({ src: p.src, label: placeLabel(p.src) })), place), text(tr("back to how it started"))], with: (_, x) => `reset ${x}` };
  }
  if ((m = LET.exec(s))) {
    const [, name, v] = m as unknown as [string, string, string];
    const ty = scope.typeOf(v);
    return ty ? { parts: [text(tr("Keep")), value("value", tr("What to keep"), ty, v), text(tr("as “{1}”", nameWords(name)))], with: (_, x) => `let ${name} = ${x}` } : null;
  }
  if ((m = /^goto\s+(\w+)$/.exec(s))) {
    const to = m[1]!;
    if (!view.stations.some((x) => x.name === to)) return null;
    return { parts: [text(tr("Go to the screen")), choice("screen", tr("Screen"), view.stations.map((x) => ({ src: x.name, label: x.name })), to)], with: (_, x) => `goto ${x}` };
  }
  if ((m = /^wait\s+(\S+)$/.exec(s))) return { parts: [text(tr("Wait")), value("time", tr("How long"), "Duration", m[1]!)], with: (_, x) => `wait ${x}` };
  if ((m = /^(toast|log)\.(info|success|warn|error|debug)\(([\s\S]*)\)$/.exec(s))) {
    const [, obj, level, arg] = m as unknown as [string, string, string, string];
    if (splitArgs(arg).length !== 1) return null;
    const v = arg.trim() === `"${BLANK}"` ? BLANK : arg.trim();
    return {
      parts: [text(obj === "toast" ? tr("Show") : tr("Write")), choice("level", tr("Kind"), obj === "toast" ? TOAST : LOG, level), text(obj === "toast" ? tr("that says") : tr("in the log:")), value("text", tr("Words"), "String", v)],
      with: (id, x) => (id === "level" ? `${obj}.${x}(${v})` : `${obj}.${level}(${x})`),
    };
  }
  if ((m = /^(\w+)\.(info|ok|warn|fail)\(([\s\S]*)\)$/.exec(s)) && partKind(view, scope.station, m[1]!) === "StatusBanner") {
    const [, obj, level, arg] = m as unknown as [string, string, string, string];
    if (splitArgs(arg).length !== 1) return null;
    const v = arg.trim() === `"${BLANK}"` ? BLANK : arg.trim();
    return {
      parts: [text(tr("Show")), choice("level", tr("Kind"), BANNER, level), text(tr("in {1} that says", nounWords(obj, "StatusBanner", catalog))), value("text", tr("Words"), "String", v)],
      with: (id, x) => (id === "level" ? `${obj}.${x}(${v})` : `${obj}.${level}(${x})`),
    };
  }
  if ((m = /^audio\.play\((Cue\.\w+)\)$/.exec(s))) {
    return { parts: [text(tr("Play the sound")), choice("cue", tr("Sound"), BUILTIN_ENUMS["Cue"]!.map((c) => ({ src: `Cue.${c}`, label: tr(c) })), m[1]!)], with: (_, x) => `audio.play(${x})` };
  }
  if ((m = /^(match\s+)await\s+(\w+)\.(\w+)\(([\s\S]*?)\)\s*(\{\n[\s\S]*)$/.exec(s) ?? /^(let\s+\w+\s*=\s*)?await\s+(\w+)\.(\w+)\(([\s\S]*)\)$/.exec(s))) {
    // What stands before the call, and the answer rows after it, are kept as they are.
    const [, lead = "", obj, name, argSrc, rest = ""] = m as unknown as [string, string | undefined, string, string, string, string | undefined];
    const api = scope.endpoint(obj, name);
    const params: readonly CallArg[] | null | undefined = api?.params ?? behaviorArgs(view, scope, obj, name, catalog);
    if (!params) return null;
    const args = splitArgs(argSrc);
    const parts: FormPart[] = [text(api ? tr("Ask {1} for “{2}”", obj, nameWords(name)) : name === "add" ? tr("Save in {1}", nameWords(obj)) : name === "find" ? tr("Look for a record in {1}", nameWords(obj)) : `${nameWords(name)} (${nameWords(obj)})`)];
    const cells: { id: string; arg: number; key?: string; src: string }[] = [];
    // A question without values still has its form: that is where its request can be changed.
    if (params.length === 0 && !lead.startsWith("match")) return null;
    params.forEach((p, i) => {
      const rec = scope.record(p.ty);
      const cur = args[i] ?? BLANK;
      if (name === "find" && i === 0 && p.columns) {
        cells.push({ id: "0", arg: 0, src: cur });
        parts.push(choice("0", tr("Where"), p.columns.map((c) => ({ src: `"${c}"`, label: tr("the {1}", nameWords(c)) })), cur === `"${BLANK}"` ? BLANK : cur));
        return;
      }
      const open = /^\{([\s\S]*)\}$/.exec(cur);
      if (rec.length && (open || cur === BLANK)) {
        const written = new Map(splitArgs(open?.[1] ?? "").filter(Boolean).map((x) => [x.slice(0, x.indexOf(":")).trim(), x.slice(x.indexOf(":") + 1).trim()]));
        for (const f of rec) {
          const id = `${i}.${f.name}`;
          const v = written.get(f.name) ?? BLANK;
          cells.push({ id, arg: i, key: f.name, src: v });
          parts.push(value(id, nameWords(f.name), f.ty, v));
        }
      } else {
        cells.push({ id: `${i}`, arg: i, src: cur });
        parts.push(value(`${i}`, nameWords(p.name), p.ty, cur));
      }
    });
    return {
      parts,
      with: (id, x) => {
        const now = cells.map((c) => (c.id === id ? { ...c, src: x } : c));
        const out = params.map((_, i) => {
          const own = now.filter((c) => c.arg === i);
          return own[0]?.key ? `{ ${own.map((c) => `${c.key}: ${c.src}`).join(", ")} }` : (own[0]?.src ?? BLANK);
        });
        return `${lead}await ${obj}.${name}(${out.join(", ")})${rest ? ` ${rest}` : ""}`;
      },
    };
  }
  return null;
}

/** One value that a call takes. */
interface CallArg {
  readonly name: string;
  readonly ty: string;
  /** The fields of the record that a `find` can look in. */
  readonly columns?: readonly string[];
}

function behaviorArgs(view: ViewModel, scope: PlaceScope, name: string, action: string, catalog: DescriptorCatalog): readonly CallArg[] | null {
  const b = [...(scope.station?.behaviors ?? []), ...view.behaviors].find((x) => x.name === name);
  const args = b && catalog.behaviors[b.kind]?.actions[action]?.args;
  if (!args) return null;
  // `RecordStore.add(row)` takes the record type of its `rows`.
  const rows = b.props.find((p) => p.name === "rows")?.exprSrc;
  const row = rows ? /^List<([\s\S]+)>$/.exec(scope.typeOf(rows))?.[1] : undefined;
  const columns = action === "find" && row ? scope.record(row).map((f) => f.name) : null;
  return args.map((a) => ({ name: a.name, ty: a.ty === "Row" && row ? row : a.ty, ...(columns ? { columns } : {}) }));
}

/** One way to test a value: how it reads and how it is written. */
interface Op {
  readonly id: string;
  readonly label: string;
  readonly write: (x: string, v: string) => string;
  /** The type of the value compared with, or `null` when there is none. */
  readonly arg: string | null;
  readonly hint?: string | undefined;
}

/** Yes-or-no functions on a text and one more value: `contains`, `like`, `matches`, … (A-62). */
const TEXT_TESTS: readonly Op[] = BUILTIN_DESCRIPTORS.functions.flatMap((f): Op[] => {
  const says = f.words?.says;
  if (!says || f.args.length !== 2 || f.args[0]!.ty !== "String") return [];
  const { ty, sample } = f.args[1]!;
  const example = sample && (ty === "Pattern" ? patternFromSource(sample) : (wordsOf(sample) ?? textOf(sample)));
  return [{
    id: f.name,
    get label() {
      return tr(says).replace("{0}", "").replace("{1}", "").trim();
    },
    arg: ty,
    write: (x, v) => `${f.name}(${x}, ${v})`,
    get hint() {
      return example ? tr("For example {1}", example) : undefined;
    },
  }];
});
const TEXT_TEST = new RegExp(`^(${TEXT_TESTS.map((t) => t.id).join("|")})\\(([\\w.]+),\\s*([\\s\\S]+)\\)$`);

function ops(view: ViewModel, s: CondSubject): Op[] {
  const ty = s.ty.trim();
  const cmp = (o: string, label: string): Op => ({ id: o, label, arg: ty.replace(/\?$/, ""), write: (x, v) => `${x} ${o} ${v}` });
  if (ty.endsWith("?")) return [
    { id: "set", label: tr("has a value"), arg: null, write: (x) => `${x} != none` },
    { id: "unset", label: tr("has no value"), arg: null, write: (x) => `${x} == none` },
    cmp("==", tr("is")),
  ];
  if (ty === "Bool") return [
    { id: "on", label: s.state ? tr("is {1}", s.state) : tr("is on"), arg: null, write: (x) => x },
    { id: "off", label: s.state === tr("shown") ? tr("is hidden") : s.state ? tr("is not {1}", s.state) : tr("is off"), arg: null, write: (x) => `not ${x}` },
  ];
  if (ty === "String") return [
    { id: "empty", label: tr("is empty"), arg: null, write: (x) => `${x} == ""` },
    { id: "filled", label: tr("is not empty"), arg: null, write: (x) => `${x} != ""` },
    cmp("==", tr("is exactly")), cmp("!=", tr("is not")),
    ...TEXT_TESTS,
  ];
  if (ty === "Int" || ty === "Float" || ty === "Duration") return [
    cmp("==", tr("is")), cmp("!=", tr("is not")), cmp(">", tr("is more than")), cmp("<", tr("is less than")), cmp(">=", tr("is at least")), cmp("<=", tr("is at most")),
  ];
  if (ty.startsWith("List<")) return [
    { id: "empty", label: tr("is empty"), arg: null, write: (x) => `len(${x}) == 0` },
    { id: "filled", label: tr("has items"), arg: null, write: (x) => `len(${x}) > 0` },
  ];
  if (ty === "Key" || enumVariants(view, ty)) return [cmp("==", tr("is")), cmp("!=", tr("is not"))];
  return [];
}

/** The values of this event, with an answer's own fields (`r` → `r.verdict`, `r.message`). */
export function givenValues(scope: PlaceScope): { name: string; ty: string }[] {
  return [...scope.vars].reverse().flatMap((v) => {
    const rec = scope.record(v.ty);
    return rec.length ? rec.map((f) => ({ name: `${v.name}.${f.name}`, ty: f.ty })) : [{ name: v.name, ty: v.ty }];
  });
}

/** What a condition can test at this place. */
export function subjectsAt(view: ViewModel, scope: PlaceScope, catalog: DescriptorCatalog = BUILTIN_DESCRIPTORS): CondSubject[] {
  return condSubjects(view, scope.station, givenValues(scope), catalog).filter((s) => ops(view, s).length > 0);
}

function conditionForm(view: ViewModel, scope: PlaceScope, src: string, catalog: DescriptorCatalog): Form | null {
  const s = src.trim();
  if (compound(s)) return null;
  let m: RegExpExecArray | null;
  let x: string;
  let opId: string;
  let v = "";
  if ((m = /^len\(([\w.]+)\)\s*(==|>)\s*0$/.exec(s))) [x, opId] = [m[1]!, m[2] === "==" ? "empty" : "filled"];
  else if ((m = TEXT_TEST.exec(s))) [x, opId, v] = [m[2]!, m[1]!, m[3]!];
  else if ((m = /^not\s+([\w.]+)$/.exec(s))) [x, opId] = [m[1]!, "off"];
  else if (/^[\w.]+$/.test(s)) [x, opId] = [s, "on"];
  else if ((m = /^([\w.]+)\s*(==|!=|>=|<=|>|<)\s*([\s\S]+)$/.exec(s))) {
    [x, opId, v] = [m[1]!, m[2]!, m[3]!.trim()];
    if (v === "none") opId = opId === "==" ? "unset" : "set";
    else if (v === '""') opId = opId === "==" ? "empty" : "filled";
    else if (v === `Key.${BLANK}` || new RegExp(`^\\w+\\.${BLANK}$`).test(v) || v === `"${BLANK}"`) v = BLANK;
  } else return null;
  if (v === `"${BLANK}"`) v = BLANK;
  const all = subjectsAt(view, scope, catalog);
  const subject = all.find((t) => t.src === x);
  if (!subject) return null;
  const list = ops(view, subject);
  const op = list.find((o) => o.id === opId);
  if (!op) return null;
  const parts: FormPart[] = [
    text(tr("If")),
    choice("subject", tr("What to check"), all.map((t) => ({ src: t.src, label: t.words, group: t.group })), x),
    choice("op", tr("How"), list.map((o) => ({ src: o.id, label: o.label })), opId),
  ];
  if (op.arg !== null) parts.push({ kind: "value", id: "value", label: tr("Compared with"), ty: op.arg, src: v || BLANK, ...(op.arg === "Pattern" ? { fixed: true } : {}), ...(op.hint ? { hint: op.hint } : {}) });
  return {
    parts,
    with: (id, next) => {
      if (id === "value") return op.write(x, next);
      if (id === "op") {
        const o = list.find((k) => k.id === next)!;
        return o.write(x, o.arg !== null && o.arg === op.arg ? v || BLANK : BLANK);
      }
      const t = all.find((k) => k.src === next)!;
      const o = ops(view, t);
      const keep = o.find((k) => k.id === opId) ?? o[0]!;
      return keep.write(next, t.ty === subject.ty && v ? v : BLANK);
    },
  };
}

/** The form for `src`, or `null` when it is best edited as code. */
export function formFor(what: "action" | "condition", view: ViewModel, scope: PlaceScope, src: string, catalog: DescriptorCatalog = BUILTIN_DESCRIPTORS, allowUnnamed = false): Form | null {
  return what === "action" ? actionForm(view, scope, src, catalog, allowUnnamed) : conditionForm(view, scope, src, catalog);
}

/** `true` when nothing is left to fill in. A `…` inside a longer text is just part of the text. */
export function isComplete(src: string): boolean {
  return !src.replace(/"(?!…")(?:[^"\\]|\\.)*"/g, '""').includes(BLANK);
}

// ---- values -------------------------------------------------------------------------------

/** `"Hello {code}"` → `Hello {code}`; `null` if the source is not one plain text. */
export function textOf(src: string): string | null {
  const m = /^"((?:[^"\\\n]|\\.)*)"$/.exec(src.trim());
  return m ? m[1]!.replace(/\\(["\\])/g, "$1") : null;
}

export function textSource(plain: string): string {
  return `"${plain.replace(/\\(?![nt])/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** `["FAIL", "ERROR"]` → `FAIL, ERROR`; `null` if the source is not a list of plain words. */
export function wordsOf(src: string): string | null {
  const m = /^\[([\s\S]*)\]$/.exec(src.trim());
  if (!m) return null;
  const words = splitArgs(m[1]!).filter((w) => w !== "").map(textOf);
  return words.every((w) => w !== null && w !== "" && !/[,{}]|^\s|\s$/.test(w)) ? words.join(", ") : null;
}

/** Words with commas between them, as a list; a blank when there is none. */
export function wordsSource(plain: string): string {
  const words = plain.split(",").map((w) => w.trim()).filter((w) => w !== "");
  return words.length === 0 ? BLANK : `[${words.map((w) => textSource(w.replace(/[{}]/g, "$&$&"))).join(", ")}]`;
}

export type TimeUnit = "ms" | "s" | "m" | "h";

/** `250ms` → `{ n: "250", unit: "ms" }`; `null` for anything else (`1m30s`, `config.wait`). */
export function durationOf(src: string): { n: string; unit: TimeUnit } | null {
  const m = /^(\d+)(ms|s|m|h)$/.exec(src.trim());
  return m ? { n: m[1]!, unit: m[2] as TimeUnit } : null;
}

/** The choices of a type that has a fixed set: yes / no, an enum, a key. */
export function choicesOf(view: ViewModel, ty: string): readonly FormOption[] | null {
  const t = ty.trim();
  if (t === "Bool") return [{ src: "true", label: tr("Yes") }, { src: "false", label: tr("No") }];
  if (t === "Key") return ["Enter", "Escape", "Tab", "Space", "Backspace", "Up", "Down", "Left", "Right", ...Array.from({ length: 12 }, (_, i) => `F${i + 1}`)].map((k) => ({ src: `Key.${k}`, label: k }));
  return enumVariants(view, t)?.map((v) => ({ src: `${t}.${v}`, label: BUILTIN_ENUMS[t] && !view.enums.some((e) => e.name === t) ? tr(v) : v })) ?? null;
}

/**
 * Actions that wait for an answer: asking a server, saving a record. Each comes with a row for
 * "it worked" and one for "something went wrong", so the author fills in what happens next.
 */
export function askChoices(view: ViewModel, scope: PlaceScope, catalog: DescriptorCatalog = BUILTIN_DESCRIPTORS): PickItem[] {
  const out: PickItem[] = [];
  const add = (label: string, call: string, params: readonly unknown[], group: string): void => {
    const args = params.map(() => BLANK).join(", ");
    out.push({ label, src: `match await ${call}(${args}) {\n  Ok(answer) => {}\n  Err(_) => toast.error("That did not work. Try again.")\n}`, group, needsInput: params.length > 0 });
  };
  for (const api of view.apis) {
    for (const e of api.endpoints) {
      // A stream is listened to with an HttpStream behavior, not asked.
      if (e.method === "SSE") continue;
      const params = scope.endpoint(api.name, e.name)?.params;
      if (params) add(tr("Ask {1} for “{2}”", api.name, nameWords(e.name)), `${api.name}.${e.name}`, params, tr("Servers"));
    }
  }
  for (const b of [...(scope.station?.behaviors ?? []), ...view.behaviors]) {
    for (const [a, d] of Object.entries(catalog.behaviors[b.kind]?.actions ?? {})) {
      if (!d.async) continue;
      const noun = nounWords(b.name, b.kind, catalog);
      if (d.return_ty.endsWith("?")) {
        out.push({ label: tr("Look for a record in {1}", noun), src: `match await ${b.name}.${a}(${d.args.map(() => BLANK).join(", ")}) {\n  Some(found) => {}\n  None => {}\n}`, group: tr("Devices and timers"), needsInput: true });
        continue;
      }
      if (!d.return_ty.startsWith("Result")) continue;
      const file = FILE_WORDS[a];
      add(file ? file.replace("{1}", noun) : a === "add" ? tr("Save a record in {1}, with steps for when it fails", noun) : a === "export" ? tr("Export {1} to a file, with steps for when it fails", noun) : tr("{1} with {2}", tr(nameWords(a)), noun), `${b.name}.${a}`, d.args.filter((x) => !x.optional), tr("Devices and timers"));
    }
  }
  return out;
}
