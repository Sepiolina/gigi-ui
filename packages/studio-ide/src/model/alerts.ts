/**
 * Popups in the Event Sheet (A-54, A-81): reads `await alert.show/ask/choose/hold/unlock(…)` from its source,
 * puts it in words, and gives it a fill-in form. The form keeps an `ask`'s buttons and the rows
 * under it together: renaming a button renames its row. Pure: no DOM.
 */
import { listTexts, texts, tr, trParts } from "../i18n/index.js";
import type { BranchView } from "@gembarq/ir-types/edit";
import { nameWords, valueWords, type PickItem, type WordPart } from "./catalog.js";
import { BLANK, splitArgs, textOf, type Form, type FormOption, type FormPart } from "./forms.js";

export type AlertAction = "show" | "ask" | "choose" | "hold" | "unlock";

/** One popup call, cut into its pieces as written. */
export interface AlertCall {
  /** What stands before `await`: nothing, `match ` or `let code = `. */
  readonly lead: string;
  readonly action: AlertAction;
  readonly args: readonly string[];
  /** What follows the call: the rows of a `match`, with their braces. */
  readonly rest: string;
}

/** Where the bracket opened before `from` closes, or -1. */
function closing(src: string, from: number): number {
  let depth = 1;
  for (let i = from; i < src.length; i++) {
    const c = src[i]!;
    if (c === '"') for (i++; i < src.length && src[i] !== '"'; i++) i += src[i] === "\\" ? 1 : 0;
    else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c) && --depth === 0) return i;
  }
  return -1;
}

/** The popup call that `src` (a whole statement, or the head of a `match`) makes. */
export function alertCall(src: string): AlertCall | null {
  const s = src.trim();
  const m = /^(match\s+|let\s+\w+\s*=\s*)?await\s+alert\.(show|ask|choose|hold|unlock)\(/.exec(s);
  if (!m) return null;
  const end = closing(s, m[0].length);
  if (end < 0) return null;
  const args = splitArgs(s.slice(m[0].length, end));
  // A comma after the last argument is no argument.
  if (args.at(-1) === "") args.pop();
  return { lead: m[1] ?? "", action: m[2] as AlertAction, args, rest: s.slice(end + 1).trim() };
}

/** The items of `[a, b]`, or `null` for any other list. */
function items(src: string | undefined): string[] | null {
  const m = /^\[([\s\S]*)\]$/.exec((src ?? "").trim());
  return m ? splitArgs(m[1]!).filter(Boolean) : null;
}

/** The texts on the buttons of an `ask`; `null` when they are not written out. */
export function alertButtons(call: AlertCall): string[] | null {
  return call.action === "ask" ? items(call.args[2]) : null;
}

const spoken = (src: string | undefined): string => (src === undefined ? "" : (textOf(src) ?? valueWords(src)));

/** What is on the screen while the event waits, for the row of an `ask`. */
export function alertMessage(call: AlertCall): string {
  return spoken(call.args[1]);
}

const ALERT_WORDS: Readonly<Record<AlertAction, string>> = {
  show: "Show the popup {1}",
  ask: "Ask {1}",
  choose: "Let the operator choose: {1}",
  hold: "Alert {1} and wait until the button is held",
  unlock: "Alert {1} and wait for a code",
};
listTexts(Object.values(ALERT_WORDS).flatMap((w) => [w, `${w}, kept as “{2}”`]));

/** A popup in words: `Show the popup “Done”`, `Ask “Scrap this part?”`. */
export function alertParts(src: string): WordPart[] | null {
  const call = alertCall(src);
  if (!call) return null;
  const title = `“${spoken(call.args[0])}”`;
  const name = /^let\s+(\w+)/.exec(call.lead)?.[1];
  return name ? trParts(`${ALERT_WORDS[call.action]}, kept as “{2}”`, [title], [nameWords(name)]) : trParts(ALERT_WORDS[call.action], [title]);
}

/** A row under an `ask` or a `choose` in words, or `null` when `head` is no such popup. */
export function buttonWords(head: string, pattern: string): string | null {
  const action = alertCall(head)?.action;
  if (action === "choose") {
    const name = /^Some\(\s*(\w+)\s*\)$/.exec(pattern.trim())?.[1];
    if (name) return name.startsWith("_") ? tr("If one is chosen") : tr("If one is chosen (called “{1}”)", name);
    return pattern.trim() === "None" ? tr("If it is closed without a choice") : null;
  }
  if (action !== "ask") return null;
  const text = textOf(pattern.trim());
  return text !== null ? tr("If “{1}” is pressed", text) : pattern.trim() === "_" ? tr("If any other button is pressed") : null;
}

/** The buttons of the `ask` in `head` that have no row in `arms` yet. */
export function openButtons(head: string, arms: readonly BranchView[]): { pattern: string; label: string }[] {
  const call = alertCall(head);
  const have = new Set(arms.map((a) => (a.condSrc ?? "").trim()));
  if (!call || have.has("_")) return [];
  return (alertButtons(call) ?? []).filter((b) => textOf(b) !== null && !have.has(b)).map((b) => ({ pattern: b, label: buttonWords(head, b)! }));
}

/** The popups the action list offers. */
export function alertChoices(): PickItem[] {
  return [
    { label: tr("Show a popup with an OK button"), src: 'await alert.show("…", "")', group: tr("Messages and sounds"), needsInput: true },
    { label: tr("Ask with a popup and buttons"), src: 'match await alert.ask("…", "", ["Yes", "No"]) {\n  "Yes" => {}\n  "No" => {}\n}', group: tr("Messages and sounds"), needsInput: true },
    { label: tr("Let the operator choose from a list"), src: 'match await alert.choose("…", "", ["…"]) {\n  Some(choice) => {}\n  None => stop\n}', group: tr("Messages and sounds"), needsInput: true },
    { label: tr("Show an alert that is hard to close"), src: 'await alert.hold("…", "", "I have seen this")', group: tr("Messages and sounds"), needsInput: true },
    { label: tr("Show an alert that needs a code"), src: 'await alert.unlock("…", "", ["…"])', group: tr("Messages and sounds"), needsInput: true },
  ];
}

// ---- the form ------------------------------------------------------------------------------

const CLOSES: readonly FormOption[] = texts(["label"], [
  { src: "show", label: "closes with one press on OK" },
  { src: "hold", label: "closes when a button is held for 3 seconds" },
  { src: "unlock", label: "closes with a code" },
]);
const COUNTS: readonly FormOption[] = texts(["label"], [
  { src: "1", label: "1 button" },
  { src: "2", label: "2 buttons" },
  { src: "3", label: "3 buttons" },
]);
const TONES: readonly FormOption[] = texts(["label"], [
  { src: "Tone.Info", label: "blue (information)" },
  { src: "Tone.Success", label: "green (good news)" },
  { src: "Tone.Warn", label: "yellow (a warning)" },
  { src: "Tone.Danger", label: "red (danger)" },
  { src: "Tone.Neutral", label: "grey" },
  { src: "Tone.Teal", label: "teal" },
  { src: "Tone.Violet", label: "violet" },
  { src: "Tone.Pink", label: "pink" },
  { src: "Tone.Orange", label: "orange" },
]);
const DEFAULT_TONE: Readonly<Record<AlertAction, string>> = { show: "Tone.Info", ask: "Tone.Info", choose: "Tone.Info", hold: "Tone.Danger", unlock: "Tone.Danger" };
const TONE_AT: Readonly<Record<AlertAction, number>> = { show: 2, ask: 3, choose: 4, hold: 3, unlock: 3 };

const text = (t: string): FormPart => ({ kind: "text", text: t });
const choice = (id: string, label: string, options: readonly FormOption[], src: string): FormPart => ({ kind: "choice", id, label, options, src });
const value = (id: string, label: string, ty: string, src: string, fixed = false): FormPart => ({ kind: "value", id, label, ty, src, ...(fixed ? { fixed } : {}) });

/** `"…"` and an empty text are blanks that must be filled in. */
const blankOf = (src: string | undefined): string => (src === undefined || src === `"${BLANK}"` || src === '""' ? BLANK : src);

interface Row {
  readonly pattern: string;
  /** From its pattern to the next row, or to the closing brace. */
  readonly after: string;
}

/** Cuts `{ "Yes" => … "No" => … }` into rows. `null` when it is not made of rows. */
function rowsOf(rest: string): { readonly open: string; readonly rows: readonly Row[] } | null {
  if (!rest.startsWith("{") || !rest.endsWith("}")) return null;
  const at: { from: number; to: number }[] = [];
  let depth = 0;
  let from = -1;
  let to = 0;
  for (let i = 1; i < rest.length - 1; i++) {
    const c = rest[i]!;
    if (c === "/" && rest[i + 1] === "/") {
      i = rest.indexOf("\n", i);
      if (i < 0) return null;
      continue;
    }
    // A pattern is the last word or text before its `=>`.
    if (depth === 0 && c === "=" && rest[i + 1] === ">") {
      if (from < 0) return null;
      at.push({ from, to });
      i++;
      continue;
    }
    if (c === '"') {
      const start = i;
      for (i++; i < rest.length && rest[i] !== '"'; i++) i += rest[i] === "\\" ? 1 : 0;
      if (depth === 0) [from, to] = [start, i + 1];
    } else if ("([{".includes(c)) depth++;
    else if (")]}".includes(c)) depth--;
    else if (depth === 0 && /[\w…]/.test(c)) {
      const word = /^[\w…]+/.exec(rest.slice(i))![0];
      [from, to] = [i, i + word.length];
      i += word.length - 1;
    }
  }
  return {
    open: rest.slice(0, at[0]?.from ?? rest.length - 1),
    rows: at.map((a, i) => ({ pattern: rest.slice(a.from, a.to), after: rest.slice(a.to, at[i + 1]?.from ?? rest.length - 1) })),
  };
}

/** Stands for the row of button `i` while its text is empty, or the same as another button's. */
const held = (i: number): string => `${BLANK}${i}`;

function askForm(call: AlertCall): Form | null {
  const buttons = alertButtons(call)?.map(blankOf);
  const isMatch = call.lead.startsWith("match");
  const body = isMatch ? rowsOf(call.rest) : null;
  if (!buttons || buttons.length < 1 || buttons.length > 3 || (isMatch && !body)) return null;
  const title = blankOf(call.args[0]);
  const message = call.args[1] ?? '""';
  const tone = call.args[3] ?? DEFAULT_TONE.ask;
  if (!TONES.some((t) => t.src === tone)) return null;
  const rows = body?.rows ?? [];
  const rowOf = buttons.map((b, i) => {
    const own = rows.findIndex((r) => r.pattern === held(i));
    return own >= 0 ? own : rows.findIndex((r) => r.pattern === b);
  });

  const write = (o: { title?: string; message?: string; tone?: string; buttons?: readonly string[] }): string => {
    const next = o.buttons ?? buttons;
    const color = o.tone ?? tone;
    const args = [o.title ?? title, o.message ?? message, `[${next.join(", ")}]`, ...(color === DEFAULT_TONE.ask ? [] : [color])];
    let rest = call.rest;
    if (body) {
      const unsure = (b: string): boolean => b === BLANK || next.filter((x) => x === b).length > 1;
      const kept = rows
        .map((r, k) => {
          const i = rowOf.indexOf(k);
          if (i < 0) return r;
          if (i >= next.length) return null;
          return { ...r, pattern: unsure(next[i]!) ? held(i) : next[i]! };
        })
        .filter((r) => r !== null);
      // A `_` row covers a new button already.
      const added = kept.some((r) => r.pattern === "_") ? [] : next.slice(buttons.length).map((_, k) => ({ pattern: held(buttons.length + k), after: " => {}\n" }));
      const last = kept.at(-1);
      if (added.length && last && !last.after.endsWith("\n")) kept[kept.length - 1] = { ...last, after: `${last.after}\n` };
      kept.push(...added);
      rest = `${body.open}${kept.map((r) => `${r.pattern}${r.after}`).join("")}}`;
    }
    return `${call.lead}await alert.ask(${args.join(", ")})${rest ? ` ${rest}` : ""}`;
  };

  const twice = buttons.some((b, i) => b !== BLANK && buttons.indexOf(b) !== i);
  return {
    parts: [
      text(tr("Ask with a popup and")),
      choice("count", tr("How many buttons"), COUNTS, String(buttons.length)),
      text(tr("in")),
      choice("tone", tr("Colour"), TONES, tone),
      value("title", tr("Title"), "String", title),
      value("message", tr("Message (can stay empty)"), "String", message),
      ...buttons.map((b, i) => value(`button${i}`, tr("Button {1}", i + 1), "String", b, true)),
      ...(twice ? [text(tr("Two buttons say the same. Give each its own words."))] : []),
    ],
    with: (id, x) => {
      if (id === "count") {
        const n = Number(x);
        return write({ buttons: n < buttons.length ? buttons.slice(0, n) : [...buttons, ...Array<string>(n - buttons.length).fill(BLANK)] });
      }
      const at = /^button(\d)$/.exec(id)?.[1];
      if (at !== undefined) return write({ buttons: buttons.map((b, i) => (i === Number(at) ? blankOf(x) : b)) });
      return write(id === "title" ? { title: blankOf(x) } : { [id]: id === "message" && x === BLANK ? '""' : x });
    },
  };
}

/** A list to choose from (A-81). The rows under it stay as they are. */
function chooseForm(call: AlertCall): Form | null {
  const { args } = call;
  const tone = args[4] ?? DEFAULT_TONE.choose;
  if (!TONES.some((t) => t.src === tone)) return null;
  const now = { title: blankOf(args[0]), message: args[1] ?? '""', options: args[2] === `["${BLANK}"]` ? BLANK : (args[2] ?? BLANK), current: args[3] ?? "none", tone };
  return {
    parts: [
      text(tr("Let the operator choose from a list in")),
      choice("tone", tr("Colour"), TONES, tone),
      value("title", tr("Title"), "String", now.title),
      value("message", tr("Message (can stay empty)"), "String", now.message),
      value("options", tr("What to choose from"), "List<String>", now.options),
      value("current", tr("Chosen now (can stay empty)"), "String?", now.current === "none" ? '""' : now.current),
    ],
    with: (id, x) => {
      const n = { ...now, [id]: id === "message" && x === BLANK ? '""' : id === "current" && (x === BLANK || x === '""') ? "none" : id === "title" ? blankOf(x) : x };
      const last = n.tone === DEFAULT_TONE.choose ? [] : [n.tone];
      const current = last.length > 0 || n.current !== "none" ? [n.current] : [];
      return `${call.lead}await alert.choose(${[n.title, n.message, n.options, ...current, ...last].join(", ")})${call.rest ? ` ${call.rest}` : ""}`;
    },
  };
}

/** The form of a popup, or `null` when it is best edited as code. */
export function alertForm(src: string): Form | null {
  const call = alertCall(src);
  if (!call) return null;
  if (call.action === "ask") return askForm(call);
  if (call.action === "choose") return chooseForm(call);
  if (call.rest || call.lead.startsWith("match")) return null;
  const { action, args } = call;
  const title = blankOf(args[0]);
  const message = args[1] ?? '""';
  const tone = args[TONE_AT[action]] ?? DEFAULT_TONE[action];
  if (!TONES.some((t) => t.src === tone)) return null;
  const codes = action === "unlock" ? items(args[2]) : null;
  // One code is one field; several, or a list kept in a value, are written as a list.
  const one = codes?.length === 1;
  const how = action === "hold" ? blankOf(args[2]) : action === "unlock" ? (one ? blankOf(codes[0]) : (args[2] ?? BLANK)) : null;

  const write = (o: { action?: AlertAction; title?: string; message?: string; tone?: string; how?: string }): string => {
    const a = o.action ?? action;
    const moved = a !== action;
    // An alert keeps the usual colour of its kind unless the author chose another.
    const color = o.tone ?? (moved && tone === DEFAULT_TONE[action] ? DEFAULT_TONE[a] : tone);
    const third = a === "hold" ? [moved ? '"I have seen this"' : (o.how ?? how!)] : a === "unlock" ? [moved ? `[${BLANK}]` : one ? `[${o.how ?? how!}]` : (o.how ?? how!)] : [];
    // Only an `unlock` gives something to keep.
    const lead = a === "unlock" ? call.lead : "";
    return `${lead}await alert.${a}(${[o.title ?? title, o.message ?? message, ...third, ...(color === DEFAULT_TONE[a] ? [] : [color])].join(", ")})`;
  };
  return {
    parts: [
      text(tr("Show a popup that")),
      choice("action", tr("How it closes"), CLOSES, action),
      text(tr("in")),
      choice("tone", tr("Colour"), TONES, tone),
      value("title", tr("Title"), "String", title),
      value("message", tr("Message (can stay empty)"), "String", message),
      ...(action === "hold" ? [value("how", tr("Words on the button"), "String", how!, true)] : []),
      ...(action === "unlock" ? [value("how", one ? tr("Code that closes it") : tr("Codes that close it"), one ? "String" : "List<String>", how!)] : []),
    ],
    with: (id, x) => {
      if (id === "message") return write({ message: x === BLANK ? '""' : x });
      if (id === "title" || id === "how") return write({ [id]: blankOf(x) });
      return write({ [id]: x });
    },
  };
}
