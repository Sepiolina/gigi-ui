/**
 * Plain-language catalog for the Studio pickers: what each widget is for, which triggers and
 * actions are available in a scope, and the values of the built-in enums. The words here are
 * UI only; the file format keeps its own names.
 */
import { BUILTIN_DESCRIPTORS, type DescriptorCatalog } from "@gembarq/ir-types";
import type { StationView, ViewModel, WidgetView } from "@gembarq/ir-types/edit";
import { HTTP_STATUS_WORDS } from "@gembarq/runtime-core";
import { alertChoices, alertParts, buttonWords } from "./alerts.js";

export type WidgetGroup = "show" | "ask" | "arrange";

export interface WidgetInfo {
  readonly icon: string;
  readonly label: string;
  readonly blurb: string;
  readonly group: WidgetGroup;
  /** Shown first and highlighted. */
  readonly common?: boolean;
  /** Props shown above the Inspector's "More" fold (besides written and required ones). */
  readonly mainProps?: readonly string[];
}

export const WIDGET_GROUPS: readonly { id: WidgetGroup; label: string }[] = [
  { id: "show", label: "Show" },
  { id: "ask", label: "Ask the operator" },
  { id: "arrange", label: "Arrange" },
];

export const WIDGET_INFO: Readonly<Record<string, WidgetInfo>> = {
  Heading: { icon: "H", label: "Title", blurb: "A big line of text at the top", group: "show", common: true, mainProps: ["text", "level", "tone"] },
  Text: { icon: "T", label: "Text", blurb: "A line or paragraph of text", group: "show", common: true, mainProps: ["text", "size", "tone"] },
  StatusBanner: { icon: "▬", label: "Status banner", blurb: "A large coloured message, like PASS or FAIL", group: "show", common: true, mainProps: ["text", "tone", "size"] },
  Badge: { icon: "●", label: "Badge", blurb: "A small coloured label, like ONLINE", group: "show", mainProps: ["text", "tone"] },
  KeyValue: { icon: "☷", label: "Info list", blurb: "Label and value pairs, like Operator: Somchai", group: "show", mainProps: ["items", "tone"] },
  DataTable: { icon: "▦", label: "Table", blurb: "Rows and columns of data", group: "show", common: true, mainProps: ["rows", "row_key", "height"] },
  ProgressBar: { icon: "▰", label: "Progress bar", blurb: "Shows how far along something is", group: "show", mainProps: ["value", "max", "label", "tone"] },
  Image: { icon: "▣", label: "Picture", blurb: "A photo, drawing or logo that comes with the app", group: "show", mainProps: ["src", "alt"] },
  PdfView: { icon: "▤", label: "PDF viewer", blurb: "Shows a PDF, like a work instruction. Operators zoom, drag and search it", group: "show", common: true, mainProps: ["src", "file", "page"] },
  FileList: { icon: "☰", label: "File list", blurb: "The newest files of a folder, to pick one or tick several", group: "ask", common: true, mainProps: ["folder", "bind", "checked", "choose"] },
  FileView: { icon: "¶", label: "File viewer", blurb: "Shows what a log or text file says, with search. Lines with words you name stand out", group: "show", mainProps: ["file", "highlight", "follow"] },
  LogView: { icon: "≣", label: "Log", blurb: "A scrolling list of messages", group: "show", mainProps: ["rows", "text"] },
  Button: { icon: "⏺", label: "Button", blurb: "Something to press", group: "ask", common: true, mainProps: ["text", "variant", "tone", "size"] },
  TextInput: { icon: "⌨", label: "Text box", blurb: "The operator types or scans text", group: "ask", common: true, mainProps: ["label", "bind", "placeholder", "pattern"] },
  NumberInput: { icon: "#", label: "Number box", blurb: "The operator enters a number", group: "ask", mainProps: ["label", "bind", "min", "max"] },
  Select: { icon: "▾", label: "Dropdown", blurb: "Pick one option from a list", group: "ask", mainProps: ["label", "bind", "options"] },
  Toggle: { icon: "◐", label: "Switch", blurb: "On or off", group: "ask", mainProps: ["label", "bind"] },
  FileField: { icon: "▯", label: "File field", blurb: "A Browse button to pick a file from anywhere", group: "ask", mainProps: ["label", "bind", "accept", "placeholder"] },
  FolderField: { icon: "🗀", label: "Folder field", blurb: "Shows which folder is used, and lets the operator point at another", group: "ask", mainProps: ["label", "folder"] },
  FileDropZone: { icon: "⇩", label: "File drop area", blurb: "Drop files here", group: "ask", mainProps: ["hint", "accept", "multiple"] },
  Grid: { icon: "⊞", label: "Grid", blurb: "Places items in rows of 12 columns", group: "arrange", common: true, mainProps: ["cols", "gap", "padding"] },
  Flex: { icon: "⇆", label: "Row or column", blurb: "Lines items up side by side (a row) or stacked (a column)", group: "arrange", mainProps: ["direction", "gap", "align"] },
  Panel: { icon: "▢", label: "Box", blurb: "A framed box with an optional title", group: "arrange", mainProps: ["title", "tone", "padding"] },
  Tabs: { icon: "⊟", label: "Tabs", blurb: "Pages the operator switches between", group: "arrange", mainProps: ["active"] },
  Spacer: { icon: "↕", label: "Space", blurb: "Empty space between items", group: "arrange", mainProps: ["size"] },
  Column: { icon: "▥", label: "Table column", blurb: "One column of a table", group: "show", mainProps: ["title", "value", "width"] },
  Tab: { icon: "▭", label: "Tab page", blurb: "One page of Tabs", group: "arrange", mainProps: ["title", "key"] },
};

export function widgetInfo(kind: string): WidgetInfo {
  return WIDGET_INFO[kind] ?? { icon: "◇", label: kind, blurb: "", group: "show" };
}

/** A widget as Studio names it: `Text box #badge` (A-53). */
export function pieceTitle(w: { readonly kind: string; readonly id?: string | null | undefined }): string {
  return `${widgetInfo(w.kind).label}${w.id ? ` #${w.id}` : ""}`;
}

/** `true` if `query` matches a widget by its kind, friendly name or description. */
export function matchesWidget(kind: string, query: string): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const i = widgetInfo(kind);
  return [kind, i.label, i.blurb].some((s) => s.toLowerCase().includes(q));
}

/** Values of the built-in enums (RFC-001 §4 built-in sum types). */
export const BUILTIN_ENUMS: Readonly<Record<string, readonly string[]>> = {
  Tone: ["Neutral", "Info", "Success", "Warn", "Danger", "Teal", "Violet", "Pink", "Orange"],
  Variant: ["Primary", "Secondary", "Ghost", "Danger"],
  Size: ["Small", "Medium", "Large", "Giant"],
  Cue: ["Pass", "Fail", "Warn", "Info"],
};

/**
 * Ready-made input patterns (A-31), as `.gembarq` source: braces are doubled because `{...}`
 * in a string is interpolation.
 */
export const PATTERN_PRESETS: readonly { label: string; src: string }[] = [
  { label: "Digits only", src: '"[0-9]+"' },
  { label: "Exactly 4 digits", src: '"[0-9]{{4}}"' },
  { label: "Exactly 6 digits", src: '"[0-9]{{6}}"' },
  { label: "Exactly 8 digits", src: '"[0-9]{{8}}"' },
  { label: "Letters and digits", src: '"[A-Za-z0-9]+"' },
  { label: "Code like AB-1234", src: '"[A-Z]{{2}}-[0-9]{{4}}"' },
  { label: "Serial like SN-123456", src: '"SN-[0-9]{{6}}"' },
];

/**
 * Turns a `pattern:` source (a plain string literal) into the pattern text the runtime uses,
 * or `null` if the source is not a plain literal.
 */
export function patternFromSource(src: string | null): string | null {
  if (!src) return null;
  const m = /^"((?:[^"\\]|\\.)*)"$/.exec(src.trim());
  if (!m) return null;
  let out = "";
  const body = m[1]!;
  for (let i = 0; i < body.length; i++) {
    const c = body[i]!;
    const n = body[i + 1];
    if (c === "\\" && n !== undefined) {
      out += n === "n" ? "\n" : n === "t" ? "\t" : n === "r" ? "\r" : n;
      i++;
    } else if ((c === "{" || c === "}") && n === c) {
      out += c;
      i++;
    } else if (c === "{" || c === "}") {
      return null; // interpolation: not a plain pattern
    } else {
      out += c;
    }
  }
  return out;
}

/** Whether `value` matches the whole `pattern:` source; `null` if the pattern can't be read. */
export function testPattern(src: string | null, value: string): boolean | null {
  const pattern = patternFromSource(src);
  if (pattern === null) return null;
  try {
    return new RegExp(`^(?:${pattern})$`, "u").test(value);
  } catch {
    return null;
  }
}

/** Choices for a prop's quick picker, or `null` if the type has none. */
export function quickChoices(ty: string | undefined, name?: string): { label: string; src: string }[] | null {
  if (name === "pattern") return [...PATTERN_PRESETS];
  if (!ty) return null;
  const bare = ty.replace(/^Expr<(.*)>$/, "$1");
  if (bare === "Bool") return [{ label: "yes", src: "true" }, { label: "no", src: "false" }];
  const values = BUILTIN_ENUMS[bare];
  return values ? values.map((v) => ({ label: v, src: `${bare}.${v}` })) : null;
}

// ---- Event Sheet pickers ------------------------------------------------------------------

export interface PickItem {
  /** Plain-language line. */
  readonly label: string;
  /** Source to insert. `…` marks the part the user still has to fill in. */
  readonly src: string;
  readonly group: string;
  /** The source needs editing before it is complete. */
  readonly needsInput: boolean;
}

/** `badge_scanner` → `badge scanner` (A-40; `gembarq-edit/src/words.rs::name_words` matches). */
export function nameWords(name: string): string {
  return name
    .replace(/([a-z0-9])([A-Z])/g, (_, a: string, b: string) => `${a} ${b.toLowerCase()}`)
    .replace(/_+/g, " ")
    .trim();
}

/** The plain-word noun of a widget or behavior kind, from its descriptor (A-42). */
function kindNoun(kind: string | undefined, catalog: DescriptorCatalog): { word: string; also: readonly string[] } | null {
  if (!kind) return null;
  const n = catalog.widgets[kind]?.noun ?? catalog.behaviors[kind]?.noun;
  return n ? { word: n.word, also: n.also ?? [] } : null;
}

/**
 * A widget or behavior as an author says it: `the sign in button` (A-40; `words.rs::noun`).
 * Each kind's noun is in its descriptor, which the compiler reads too.
 */
export function nounWords(name: string, kind?: string, catalog: DescriptorCatalog = BUILTIN_DESCRIPTORS): string {
  const w = nameWords(name);
  const noun = kindNoun(kind, catalog);
  const suffix = noun?.word ?? "";
  const last = w.split(" ").at(-1) ?? "";
  if (suffix.startsWith(`${last} `)) return `the ${w}${suffix.slice(last.length)}`;
  const has =
    !suffix ||
    w.endsWith(suffix) ||
    (noun?.also.includes(last) ?? false);
  return has ? `the ${w}` : `the ${w} ${suffix}`;
}


/**
 * A trigger in words, as the engine words it in the sheet (`words.rs::trigger_words`); both read
 * the wording from the descriptors.
 */
function triggerLabel(target: string, kind: string, trigger: string, catalog: DescriptorCatalog): string {
  const words = catalog.trigger_words[trigger];
  return words ? words.replace("{name}", nounWords(target, kind, catalog)) : `When ${target}.${trigger} happens`;
}

/** `local.lot` → `the lot`, `global.line_id` → `the line id`. */
export function placeNoun(place: string): string {
  return `the ${nameWords(place.split(".").at(-1) ?? place)}`;
}

export function eachWidget(list: readonly WidgetView[], out: WidgetView[] = []): WidgetView[] {
  for (const w of list) {
    out.push(w);
    eachWidget(w.children, out);
  }
  return out;
}

/** Triggers a new event can start from, in the app scope or a station. */
export function triggerChoices(view: ViewModel, station: StationView | null, catalog: DescriptorCatalog = BUILTIN_DESCRIPTORS): PickItem[] {
  const out: PickItem[] = [];
  const add = (label: string, src: string, group: string): void => {
    out.push({ label, src, group, needsInput: false });
  };
  if (station) {
    add("When the screen opens", "station.enter", "Screen");
    add("When the screen closes", "station.exit", "Screen");
    for (const w of eachWidget(station.widgets)) {
      if (!w.id) continue;
      for (const [t, d] of Object.entries(catalog.widgets[w.kind]?.triggers ?? {})) {
        const binders = d.binders.map((b) => b.name).join(", ");
        add(triggerLabel(w.id, w.kind, t, catalog), `${w.id}.${t}${binders ? `(${binders})` : ""}`, "On screen");
      }
    }
  } else {
    add("When the app starts", "app.start", "App");
    add("When something goes wrong", "app.error(err)", "App");
  }
  const behaviors = station ? station.behaviors : view.behaviors;
  for (const b of behaviors) {
    for (const [t, d] of Object.entries(catalog.behaviors[b.kind]?.triggers ?? {})) {
      const binders = d.binders.map((x) => x.name).join(", ");
      add(triggerLabel(b.name, b.kind, t, catalog), `${b.name}.${t}${binders ? `(${binders})` : ""}`, "Devices and timers");
    }
  }
  const fields = [...view.globals.map((f) => `global.${f.name}`), ...(station?.locals.map((f) => `local.${f.name}`) ?? [])];
  for (const f of fields) add(`When ${placeNoun(f)} changes`, `change ${f}(old, new)`, "Values");
  return out;
}

const ACTION_WORDS: Readonly<Record<string, string>> = {
  start: "Start",
  stop: "Stop",
  restart: "Restart",
  clear: "Clear",
  open: "Open",
  close: "Close",
  next: "Confirm the current step of",
  back: "Go back one step in",
  add: "Save a record in",
  export: "Export to CSV:",
  refresh: "Look for new files in",
  choose: "Let the operator pick another place for",
  use_default: "Go back to the usual place of",
};

/** Actions a new row can do, in the app scope or a station. Calls that wait for an answer are in `forms.ts::askChoices`. */
export function actionChoices(view: ViewModel, station: StationView | null, catalog: DescriptorCatalog = BUILTIN_DESCRIPTORS): PickItem[] {
  const out: PickItem[] = [];
  const add = (label: string, src: string, group: string, needsInput = src.includes("…")): void => {
    out.push({ label, src, group, needsInput });
  };
  const places = [
    ...(station?.locals.map((f) => ({ src: `local.${f.name}`, ty: f.typeSrc, group: "This screen's values" })) ?? []),
    ...view.globals.map((f) => ({ src: `global.${f.name}`, ty: f.typeSrc, group: "App values" })),
  ];
  for (const s of view.stations) if (s.name !== station?.name) add(`Go to the ${nameWords(s.name)} screen`, `goto ${s.name}`, "Screens");
  add("Show a message", 'toast.info("…")', "Messages and sounds");
  add("Show good news", 'toast.success("…")', "Messages and sounds");
  add("Show a problem", 'toast.error("…")', "Messages and sounds");
  out.push(...alertChoices());
  for (const cue of BUILTIN_ENUMS["Cue"]!) add(`Play the ${cue} sound`, `audio.play(Cue.${cue})`, "Messages and sounds");
  for (const p of places) {
    add(`Set ${placeNoun(p.src)} to…`, `set ${p.src} = …`, p.group);
    if (p.ty === "Int" || p.ty === "Float") add(`Add to ${placeNoun(p.src)}…`, `set ${p.src} += …`, p.group);
  }
  for (const p of places) add(`Put ${placeNoun(p.src)} back to how it started`, `reset ${p.src}`, p.group);
  const behaviors = [...(station?.behaviors ?? []), ...view.behaviors];
  for (const b of behaviors) {
    for (const [a, d] of Object.entries(catalog.behaviors[b.kind]?.actions ?? {})) {
      if (d.async && d.return_ty.startsWith("Result")) continue;
      const args = d.args.map(() => "…").join(", ");
      const verb = ACTION_WORDS[a] ?? a.replace(/_/g, " ");
      add(`${verb[0]!.toUpperCase()}${verb.slice(1)} ${nounWords(b.name, b.kind, catalog)}`, `${d.async ? "await " : ""}${b.name}.${a}(${args})`, "Devices and timers");
    }
  }
  add("Wait a moment…", "wait …", "More");
  add("Stop here", "stop", "More");
  add("Write a line in the log", 'log.info("…")', "More");
  add("Write a warning in the log", 'log.warn("…")', "More");
  add("Write an error in the log", 'log.error("…")', "More");
  add("Write a detail in the log (debug)", 'log.debug("…")', "More");
  return out;
}

/** A value a condition can test: its source, its words, and its type (`String?`, `List<Row>`, …). */
export interface CondSubject {
  readonly src: string;
  readonly words: string;
  readonly ty: string;
  readonly group: string;
  /** For a device's yes/no reading: the state it names (`running`), read as "is running". */
  readonly state?: string;
}

/** The binders of a trigger source (`scanner.scan(code)`), with their types where known. */
export function triggerBinders(view: ViewModel, station: StationView | null, triggerSrc: string, catalog: DescriptorCatalog = BUILTIN_DESCRIPTORS): { name: string; ty: string }[] {
  const src = triggerSrc.trim();
  const names = (/\(([^()]*)\)\s*$/.exec(src)?.[1] ?? "").split(",").map((n) => n.trim()).filter(Boolean);
  if (names.length === 0) return [];
  const change = /^change\s+(local|global)\.(\w+)/.exec(src);
  if (change) {
    const fields = change[1] === "local" ? (station?.locals ?? []) : view.globals;
    const ty = fields.find((f) => f.name === change[2])?.typeSrc ?? "";
    return names.map((name) => ({ name, ty }));
  }
  const m = /^(\w+)\.(\w+)/.exec(src);
  let binders: readonly { ty: string }[] = [];
  if (m) {
    const [, target, trig] = m;
    const widget = station ? eachWidget(station.widgets).find((w) => w.id === target) : undefined;
    const behavior = [...(station?.behaviors ?? []), ...view.behaviors].find((b) => b.name === target);
    binders = (widget ? catalog.widgets[widget.kind]?.triggers[trig!] : behavior ? catalog.behaviors[behavior.kind]?.triggers[trig!] : undefined)?.binders ?? [];
  }
  return names.map((name, i) => ({ name, ty: binders[i]?.ty ?? "" }));
}

/** Variants of an enum the app declares or the language builds in, if `ty` names one. */
export function enumVariants(view: ViewModel, ty: string): readonly string[] | null {
  return view.enums.find((e) => e.name === ty)?.variants ?? BUILTIN_ENUMS[ty] ?? null;
}

/** The ready-made tests for one value, by its type. */
function subjectTests(view: ViewModel, s: CondSubject): { label: string; src: string }[] {
  const ty = s.ty.trim();
  const x = s.src;
  const w = s.words;
  if (ty.endsWith("?")) return [
    { label: `${w} has a value`, src: `${x} != none` },
    { label: `${w} has no value`, src: `${x} == none` },
  ];
  if (ty === "Bool" && s.state) return [
    { label: `${w} is ${s.state}`, src: x },
    { label: `${w} is not ${s.state}`, src: `not ${x}` },
  ];
  if (ty === "Bool") return [
    { label: `${w} is on (true)`, src: x },
    { label: `${w} is off (false)`, src: `not ${x}` },
  ];
  if (ty === "String") return [
    { label: `${w} is empty`, src: `${x} == ""` },
    { label: `${w} is not empty`, src: `${x} != ""` },
    { label: `${w} is exactly…`, src: `${x} == "…"` },
    { label: `${w} contains…`, src: `contains(${x}, "…")` },
    { label: `${w} starts with…`, src: `starts_with(${x}, "…")` },
  ];
  if (ty === "Int" || ty === "Float" || ty === "Duration") return [
    { label: `${w} is more than…`, src: `${x} > …` },
    { label: `${w} is less than…`, src: `${x} < …` },
    { label: `${w} equals…`, src: `${x} == …` },
  ];
  if (ty === "Key") return [{ label: `${w} is… (for example F12)`, src: `${x} == Key.…` }];
  if (ty.startsWith("List<")) return [
    { label: `${w} is empty`, src: `len(${x}) == 0` },
    { label: `${w} has items`, src: `len(${x}) > 0` },
  ];
  const variants = enumVariants(view, ty);
  if (variants) {
    return variants.length <= 8
      ? variants.map((v) => ({ label: `${w} is ${v}`, src: `${x} == ${ty}.${v}` }))
      : [{ label: `${w} is…`, src: `${x} == ${ty}.…` }];
  }
  return [];
}

/**
 * Ready-made conditions for a row's "+ condition" picker (A-45): tests on the values this event
 * has (`given`), the screen's and app's state fields, and what devices and timers report, each in plain words
 * with the source it inserts. `…` marks the part the author still types.
 */
export function conditionChoices(
  view: ViewModel,
  station: StationView | null,
  given: readonly { readonly name: string; readonly ty: string }[],
  catalog: DescriptorCatalog = BUILTIN_DESCRIPTORS,
): PickItem[] {
  const out: PickItem[] = [];
  for (const s of condSubjects(view, station, given, catalog)) {
    for (const t of subjectTests(view, s)) {
      const label = `If ${t.label}`;
      out.push({ label, src: t.src, group: s.group, needsInput: t.src.includes("…") });
    }
  }
  return out;
}

/**
 * The values a condition can test here: the ones that exist only in this event (`given`), then
 * the screen's and app's state fields, then what devices and timers report.
 */
export function condSubjects(
  view: ViewModel,
  station: StationView | null,
  given: readonly { readonly name: string; readonly ty: string }[],
  catalog: DescriptorCatalog = BUILTIN_DESCRIPTORS,
): CondSubject[] {
  const subjects: CondSubject[] = [];
  for (const b of given) subjects.push({ src: b.name, words: `the ${nameWords(b.name.split(".").at(-1)!)}`, ty: b.ty, group: "From this event" });
  for (const f of station?.locals ?? []) subjects.push({ src: `local.${f.name}`, words: placeNoun(f.name), ty: f.typeSrc, group: "This screen's values" });
  for (const f of view.globals) subjects.push({ src: `global.${f.name}`, words: placeNoun(f.name), ty: f.typeSrc, group: "App values" });
  for (const b of [...(station?.behaviors ?? []), ...view.behaviors]) {
    for (const [e, d] of Object.entries(catalog.behaviors[b.kind]?.expressions ?? {})) {
      const noun = nounWords(b.name, b.kind, catalog);
      subjects.push(
        d.ty === "Bool"
          ? { src: `${b.name}.${e}`, words: noun, ty: d.ty, group: "Devices and timers", state: nameWords(e) }
          : { src: `${b.name}.${e}`, words: `${noun}'s ${nameWords(e)}`, ty: d.ty, group: "Devices and timers" },
      );
    }
  }
  return subjects;
}

/** `true` if `query` matches a pick item's words or source. */
export function matchesPick(item: PickItem, query: string): boolean {
  const q = query.trim().toLowerCase();
  return !q || item.label.toLowerCase().includes(q) || item.src.toLowerCase().includes(q);
}

/** Replaces the `…` placeholders with nothing, leaving the cursor where the first one was. */
export function fillTemplate(src: string): { text: string; cursor: number } {
  const at = src.indexOf("…");
  return { text: src.replace(/…/g, ""), cursor: at < 0 ? src.length : at };
}

/** `log.<level>` in words (A-38). */
const LOG_WORDS: Readonly<Record<string, string>> = {
  info: "Log",
  warn: "Log a warning",
  error: "Log an error",
  debug: "Log a detail",
};

const TOAST_WORDS: Readonly<Record<string, string>> = {
  info: "Show message",
  success: "Show success",
  warn: "Show warning",
  error: "Show error",
};

/** One piece of a row's words: a value the author chose stands out from the sentence around it. */
export interface WordPart {
  readonly text: string;
  readonly value: boolean;
}

/**
 * An action row in plain words (A-32), or `null` when it is best read as code (`await` calls with
 * results, anything unusual). Named like the conditions beside it ("Set the message to …"), so
 * fuller than the diagram boxes of `flow.rs::action_words`. `kindOf` gives a device's kind.
 */
export function actionParts(src: string, kindOf: (name: string) => string | undefined = () => undefined): WordPart[] | null {
  const s = src.trim();
  let m: RegExpExecArray | null;
  const say = (strings: TemplateStringsArray, ...values: string[]): WordPart[] =>
    strings.flatMap((t, i) => [{ text: t, value: false }, ...(i < values.length ? [{ text: values[i]!, value: true }] : [])]).filter((p) => p.text !== "");
  /** Joins plain words with one value after them. */
  const then = (words: string, value: string, tail = ""): WordPart[] => say`${words}${value}${tail}`.map((p, i) => (i === 1 ? p : { ...p, value: false }));
  if ((m = /^(?:set\s+)?([\w.]+)\s*\+=\s*([\s\S]+)$/.exec(s))) return then("Add ", valueWords(m[2]!), ` to ${placeNoun(m[1]!)}`);
  if ((m = /^(?:set\s+)?([\w.]+)\s*-=\s*([\s\S]+)$/.exec(s))) return then("Subtract ", valueWords(m[2]!), ` from ${placeNoun(m[1]!)}`);
  if ((m = /^set\s+([\w.]+)\s*=\s*([\s\S]+)$/.exec(s))) return then(`Set ${placeNoun(m[1]!)} to `, valueWords(m[2]!));
  if ((m = /^reset\s+([\w.]+)$/.exec(s))) return [{ text: `Put ${placeNoun(m[1]!)} back to how it started`, value: false }];
  if ((m = /^goto\s+(\w+)$/.exec(s))) return then("Go to the ", nameWords(m[1]!), " screen");
  const popup = alertParts(s);
  if (popup) return popup;
  if (s === "stop") return [{ text: "Stop here", value: false }];
  if ((m = /^wait\s+(.+)$/.exec(s))) return then("Wait ", timeWords(m[1]!.trim()));
  if ((m = /^toast\.(info|success|warn|error)\(([\s\S]*)\)$/.exec(s))) return then(`${TOAST_WORDS[m[1]!]} `, m[2]!.trim());
  if ((m = /^audio\.play\(Cue\.(\w+)\)$/.exec(s))) return then("Play the ", m[1]!, " sound");
  if ((m = /^log\.(info|warn|error|debug)\(([\s\S]*)\)$/.exec(s))) return then(`${LOG_WORDS[m[1]!]} `, m[2]!.trim());
  if ((m = /^audio\.play\(if ([\s\S]+) then Cue\.(\w+) else Cue\.(\w+)\)$/.exec(s))) {
    const cond = m[1]!.trim().replaceAll(" == ", " is ").replaceAll(" != ", " is not ");
    return [
      ...then("Play the ", m[2]!, ` sound if ${cond}, otherwise the `),
      { text: m[3]!, value: true },
      { text: " sound", value: false },
    ];
  }
  if ((m = /^(?:(?:let\s+_\w*\s*=\s*)?await\s+)?(\w+)\.(\w+)\(\s*\)$/.exec(s))) {
    const verb = ACTION_WORDS[m[2]!];
    if (verb) return [{ text: `${verb} ${nounWords(m[1]!, kindOf(m[1]!))}`, value: false }];
  }
  return null;
}

/** {@link actionParts} as one text. */
export function describeAction(src: string, kindOf?: (name: string) => string | undefined): string | null {
  return actionParts(src, kindOf)?.map((p) => p.text).join("") ?? null;
}

/** A value as read aloud: `local.badge` → `the badge`, `true` → `yes`; anything longer as written. */
export function valueWords(src: string): string {
  const v = src.trim();
  if (v === "true") return "yes";
  if (v === "false") return "no";
  if (v === "none") return "nothing";
  if (/^(local|global|config)\.\w+$/.test(v)) return placeNoun(v);
  const choice = /^[A-Z]\w*\.([A-Z]\w*)$/.exec(v);
  return choice ? nameWords(choice[1]!) : timeWords(v);
}

const UNIT_WORDS: Readonly<Record<string, string>> = { ms: "millisecond", s: "second", m: "minute", h: "hour" };

/** `3s` → `3 seconds`. */
function timeWords(src: string): string {
  const m = /^(\d+)(ms|s|m|h)$/.exec(src);
  return m ? `${m[1]} ${UNIT_WORDS[m[2]!]}${m[1] === "1" ? "" : "s"}` : placeWord(src);
}

const placeWord = (v: string): string => (/^(local|global|config)\.\w+$/.test(v) ? placeNoun(v) : v);

/** Splits ready-made words (a condition's) into plain text and the quoted texts, numbers and times in them. */
export function wordParts(words: string): WordPart[] {
  const out: WordPart[] = [];
  let last = 0;
  for (const m of words.matchAll(/"(?:[^"\\]|\\.)*"|“[^”]*”(?! is the answer)|(?<![\w.])\d+(?:\.\d+)?(?:ms|s|m|h)?(?![\w.])/g)) {
    if (m.index > last) out.push({ text: words.slice(last, m.index), value: false });
    out.push({ text: m[0], value: true });
    last = m.index + m[0].length;
  }
  if (last < words.length) out.push({ text: words.slice(last), value: false });
  return out;
}

/** Waiting for a `Folder` or a `CsvReader` (A-60), read before its name. */
const FILE_WORDS: Readonly<Record<string, string>> = {
  read: "Read a file with",
  read_text: "Read the text of a file in",
  save: "Save a copy of a file in",
  save_text: "Save text as a file in",
  refresh: "Look for new files in",
};

const kindOfName = (view: ViewModel, name: string): string | undefined =>
  [...view.behaviors, ...view.stations.flatMap((s) => s.behaviors)].find((b) => b.name === name)?.kind;

/** The head of an answer block in words: `match await Mes.login({ … })` → `Ask Mes for “login”`. */
export function describeHead(head: string, view: ViewModel): string {
  const s = head.trim();
  const popup = alertParts(s);
  if (popup) return popup.map((p) => p.text).join("");
  let m = /^match\s+await\s+(\w+)\.(\w+)\(/.exec(s);
  if (m) {
    const [, obj, name] = m as unknown as [string, string, string];
    if (view.apis.some((a) => a.name === obj)) return `Ask ${obj} for “${nameWords(name)}”`;
    if (name === "add") return `Save a record in ${nameWords(obj)}`;
    if (name === "export") return `Export ${nameWords(obj)} to a file`;
    const file = FILE_WORDS[name];
    if (file) return `${file} ${nounWords(obj, kindOfName(view, obj))}`;
    return `${nameWords(obj)}: “${nameWords(name)}”`;
  }
  m = /^match\s+([\w.]+)$/.exec(s);
  if (m) return `Look at ${placeNoun(m[1]!)}`;
  m = /^for\s+(\w+)\s+in\s+([\w.]+)$/.exec(s);
  return m ? `For each “${m[1]}” in ${placeNoun(m[2]!)}` : s;
}

/**
 * An answer's pattern in words: `Ok(r)` → `If it worked`, `Err(Timeout)` → `If it took too long`.
 * `head` is the question it answers: under a popup, a text is a button (A-54).
 */
export function describePattern(pattern: string, afterErr = false, head = ""): string | null {
  const p = pattern.trim();
  const button = buttonWords(head, p);
  if (button) return button;
  let m: RegExpExecArray | null;
  const kept = (n: string | undefined): string => (n && !n.startsWith("_") ? ` (“${n}” is the answer)` : "");
  if ((m = /^Ok(?:\(\s*(\w+)?\s*\))?$/.exec(p))) return `If it worked${kept(m[1])}`;
  if (/^Err\(\s*Timeout\s*\)$/.test(p)) return "If it took too long";
  if (/^Err\(\s*Network\(.*\)\s*\)$/.test(p)) return "If there is no connection";
  if (/^Err\(\s*Denied\(.*\)\s*\)$/.test(p)) return "If it is not allowed";
  if (/^Err\(\s*Decode\(.*\)\s*\)$/.test(p)) return "If the answer makes no sense";
  if ((m = /^Err\(\s*Status\(\s*(\d+)\s*,.*\)\s*\)$/.exec(p))) return `If the server says ${m[1]}${HTTP_STATUS_WORDS[Number(m[1])] ? ` (${HTTP_STATUS_WORDS[Number(m[1])]})` : ""}`;
  if (/^Err\(\s*Status\(.*\)\s*\)$/.test(p)) return "If the server says no";
  if (/^Err(?:\(\s*\w*\s*\))?$/.test(p)) return afterErr ? "If anything else goes wrong" : "If something goes wrong";
  if (/^Err\(\s*NotFound\(.*\)\s*\)$/.test(p)) return "If the file is not there";
  if (/^Err\(\s*Permission\(.*\)\s*\)$/.test(p)) return "If the file may not be opened";
  if (/^Err\(\s*TooLarge\(.*\)\s*\)$/.test(p)) return "If the file is too large";
  if (/^Err\(\s*Io\(.*\)\s*\)$/.test(p)) return "If the disk has a problem";
  if ((m = /^Some\(\s*(\w+)\s*\)$/.exec(p))) return `If there is one${m[1]!.startsWith("_") ? "" : ` (called “${m[1]}”)`}`;
  if (/^(none|None)$/.test(p)) return "If there is none";
  if (p === "_") return "Otherwise";
  if (p === "true") return "If yes";
  if (p === "false") return "If no";
  if ((m = /^(?:\w+\.)?([A-Z]\w*)$/.exec(p))) return `If it is ${nameWords(m[1]!)}`;
  if (/^(".*"|-?\d+(\.\d+)?)$/.test(p)) return `If it is ${p}`;
  return null;
}

const POLICY_WORDS: Readonly<Record<string, { label: string; choice: string; tip: string }>> = {
  drop_if_busy: { label: "If busy: ignore", choice: "Ignore it", tip: "While this event is still running, new triggers are ignored (drop_if_busy)" },
  cancel_previous: { label: "If busy: restart", choice: "Stop and start over", tip: "A new trigger stops the running one and starts over (cancel_previous)" },
  queue: { label: "If busy: wait in line", choice: "Wait in line", tip: "New triggers wait and run one after another (queue)" },
};

/** Concurrency policy in plain words, with the source name in the tooltip. */
export function policyWords(policy: string): { label: string; choice: string; tip: string } {
  return POLICY_WORDS[policy] ?? { label: policy, choice: policy, tip: policy };
}
