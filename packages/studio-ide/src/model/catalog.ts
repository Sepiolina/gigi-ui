/**
 * Plain-language catalog for the Studio pickers: what each widget is for, which triggers and
 * actions are available in a scope, and the values of the built-in enums. The words here are
 * UI only; the file format keeps its own names.
 */
import { listTexts, studioLanguage, texts, tr, trNamed, trParts, type TextPart } from "../i18n/index.js";
import { BUILTIN_DESCRIPTORS, type DescriptorCatalog } from "@gembarq/ir-types";
import type { StationView, ViewModel, WidgetView } from "@gembarq/ir-types/edit";
import { HTTP_STATUS_WORDS } from "@gembarq/runtime-core";
import { alertChoices, alertParts, buttonWords } from "./alerts.js";
import { splitArgs } from "./forms.js";
import { PATTERN_PRESETS } from "./patterns.js";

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

export const WIDGET_GROUPS: readonly { id: WidgetGroup; label: string }[] = texts(["label"], [
  { id: "show", label: "Show" },
  { id: "ask", label: "Ask the operator" },
  { id: "arrange", label: "Arrange" },
]);

export const WIDGET_INFO: Readonly<Record<string, WidgetInfo>> = texts(["label", "blurb"], {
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
  Button: { icon: "⏺", label: "Button", blurb: "Something to press", group: "ask", common: true, mainProps: ["text", "picture", "icon", "variant", "tone", "size"] },
  TextInput: { icon: "⌨", label: "Text box", blurb: "The operator types or scans text", group: "ask", common: true, mainProps: ["label", "bind", "placeholder", "pattern"] },
  NumberInput: { icon: "#", label: "Number box", blurb: "The operator enters a number", group: "ask", mainProps: ["label", "bind", "min", "max"] },
  Select: { icon: "▾", label: "Dropdown", blurb: "Pick one option from a list", group: "ask", mainProps: ["label", "bind", "options"] },
  Toggle: { icon: "◐", label: "Switch", blurb: "On or off", group: "ask", mainProps: ["label", "bind"] },
  FileField: { icon: "▯", label: "File field", blurb: "A Browse button to pick a file from anywhere", group: "ask", mainProps: ["label", "bind", "accept", "placeholder"] },
  FolderField: { icon: "🗀", label: "Folder field", blurb: "Shows which folder is used, and lets the operator point at another", group: "ask", mainProps: ["label", "folder"] },
  LanguagePicker: { icon: "文", label: "Language buttons", blurb: "Lets the operator pick the language of the app", group: "ask", mainProps: ["label"] },
  FileDropZone: { icon: "⇩", label: "File drop area", blurb: "Drop files here", group: "ask", mainProps: ["hint", "accept", "multiple"] },
  Grid: { icon: "⊞", label: "Grid", blurb: "Places items in rows of 12 columns", group: "arrange", common: true, mainProps: ["cols", "gap", "padding"] },
  Flex: { icon: "⇆", label: "Row or column", blurb: "Lines items up side by side (a row) or stacked (a column)", group: "arrange", mainProps: ["direction", "gap", "align"] },
  Panel: { icon: "▢", label: "Box", blurb: "A framed box with an optional title", group: "arrange", mainProps: ["title", "tone", "padding"] },
  LockPanel: { icon: "⚿", label: "Locked values", blurb: "Fields that stay the same for many units. The operator fills them in once and presses Lock values", group: "arrange", common: true, mainProps: ["title", "icon", "tone"] },
  Popup: { icon: "❐", label: "Popup", blurb: "A window in front of the screen, with its own fields and buttons. An event opens it", group: "arrange", common: true, mainProps: ["title", "size", "closable"] },
  Tabs: { icon: "⊟", label: "Tabs", blurb: "Pages the operator switches between", group: "arrange", mainProps: ["active"] },
  Spacer: { icon: "↕", label: "Space", blurb: "Empty space between items", group: "arrange", mainProps: ["size"] },
  Column: { icon: "▥", label: "Table column", blurb: "One column of a table", group: "show", mainProps: ["title", "value", "width"] },
  Tab: { icon: "▭", label: "Tab page", blurb: "One page of Tabs", group: "arrange", mainProps: ["title", "key"] },
});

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
listTexts(Object.values(BUILTIN_ENUMS).flat());

/** Choices for a prop's quick picker, or `null` if the type has none. */
export function quickChoices(ty: string | undefined, name?: string): { label: string; src: string }[] | null {
  if (name === "pattern") return PATTERN_PRESETS.map(({ label, src }) => ({ label, src }));
  if (!ty) return null;
  const bare = ty.replace(/^Expr<(.*)>$/, "$1");
  if (bare === "Bool") return [{ label: tr("yes"), src: "true" }, { label: tr("no"), src: "false" }];
  const values = BUILTIN_ENUMS[bare];
  return values ? values.map((v) => ({ label: tr(v), src: `${bare}.${v}` })) : null;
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
  /** More words that find it: what people call it elsewhere. */
  readonly also?: string;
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
  if (!noun) return tr("the {1}", w);
  const last = w.split(" ").at(-1) ?? "";
  let word = tr(noun.word);
  // The part of the name that says the kind already: `scan button`, `scan btn`, `drop`.
  let said = "";
  if (noun.word.startsWith(`${last} `)) said = last;
  else if (w === noun.word || w.endsWith(` ${noun.word}`)) said = noun.word;
  else if (w.endsWith(noun.word)) return tr("the {1}", w);
  else if (noun.also.includes(last)) {
    said = last;
    // English keeps the author's own word for it.
    if (studioLanguage() === "en") word = last;
  }
  const own = w.slice(0, w.length - said.length).trim();
  return own ? tr("the {1} {2}", own, word) : tr("the {1}", word);
}

/**
 * A trigger in words, as the engine words it in the sheet (`words.rs::trigger_words`); both read
 * the wording from the descriptors.
 */
function triggerLabel(target: string, kind: string, trigger: string, catalog: DescriptorCatalog): string {
  const words = catalog.trigger_words[trigger];
  return words ? trNamed(words, nounWords(target, kind, catalog)) : tr("When {1}.{2} happens", target, trigger);
}

/** `local.lot` → `the lot`, `global.line_id` → `the line id`. */
export function placeNoun(place: string): string {
  return tr("the {1}", nameWords(place.split(".").at(-1) ?? place));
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
    add(tr("When the screen opens"), "station.enter", tr("Screen"));
    add(tr("When the screen closes"), "station.exit", tr("Screen"));
    for (const w of eachWidget(station.widgets)) {
      if (!w.id) continue;
      for (const [t, d] of Object.entries(catalog.widgets[w.kind]?.triggers ?? {})) {
        const binders = d.binders.map((b) => b.name).join(", ");
        add(triggerLabel(w.id, w.kind, t, catalog), `${w.id}.${t}${binders ? `(${binders})` : ""}`, tr("On screen"));
      }
    }
  } else {
    add(tr("When the app starts"), "app.start", tr("App"));
    add(tr("When something goes wrong"), "app.error(err)", tr("App"));
  }
  const behaviors = station ? station.behaviors : view.behaviors;
  for (const b of behaviors) {
    for (const [t, d] of Object.entries(catalog.behaviors[b.kind]?.triggers ?? {})) {
      const binders = d.binders.map((x) => x.name).join(", ");
      add(triggerLabel(b.name, b.kind, t, catalog), `${b.name}.${t}${binders ? `(${binders})` : ""}`, tr("Devices and timers"));
    }
  }
  const fields = [...view.globals.map((f) => `global.${f.name}`), ...(station?.locals.map((f) => `local.${f.name}`) ?? [])];
  for (const f of fields) add(tr("When {1} changes", placeNoun(f)), `change ${f}(old, new)`, tr("Values"));
  return out;
}

const ACTION_WORDS: Readonly<Record<string, string>> = texts("all", {
  start: "Start {1}",
  stop: "Stop {1}",
  restart: "Restart {1}",
  clear: "Clear {1}",
  open: "Open {1}",
  close: "Close {1}",
  next: "Confirm the current step of {1}",
  back: "Go back one step in {1}",
  add: "Save a record in {1}",
  export: "Export to CSV: {1}",
  refresh: "Look for new files in {1}",
  choose: "Let the operator pick another place for {1}",
  use_default: "Go back to the usual place of {1}",
  check: "Look whether {1} can be reached",
  lock: "Lock {1}",
  unlock: "Unlock {1}",
  focus: "Put the cursor in {1}",
  show: "Show {1}",
  hide: "Hide {1}",
  toggle: "Show or hide {1}",
});

/** Whether a widget kind supports `show()`, `hide()`, `toggle()`, and `.shown`. */
export function canHideWidget(kind: string, catalog: DescriptorCatalog = BUILTIN_DESCRIPTORS): boolean {
  return Boolean(catalog.widgets[kind]?.actions?.["hide"]);
}

/** All widgets on `station` that can be shown or hidden from events. */
export function hideableWidgets(station: StationView | null, catalog: DescriptorCatalog = BUILTIN_DESCRIPTORS): WidgetView[] {
  return eachWidget(station?.widgets ?? []).filter((w) => canHideWidget(w.kind, catalog));
}

/** `info.ok("…")` and its like: a message in a banner of the screen (A-82). */
const BANNER_WORDS: Readonly<Record<string, readonly [says: string, pick: string]>> = {
  info: ["Show {1} in {2}", "Show a message in {1}"],
  ok: ["Show {1} as good news in {2}", "Show good news in {1}"],
  warn: ["Show {1} as a warning in {2}", "Show a warning in {1}"],
  fail: ["Show {1} as a problem in {2}", "Show a problem in {1}"],
};
listTexts(Object.values(BANNER_WORDS).flat());

/** The kind of the device or widget called `name`, as seen from a screen. */
export function partKind(view: ViewModel, station: StationView | null, name: string): string | undefined {
  return [...(station?.behaviors ?? []), ...view.behaviors].find((b) => b.name === name)?.kind ?? eachWidget(station?.widgets ?? []).find((w) => w.id === name)?.kind;
}

/** Actions a new row can do, in the app scope or a station. Calls that wait for an answer are in `forms.ts::askChoices`. */
export function actionChoices(view: ViewModel, station: StationView | null, catalog: DescriptorCatalog = BUILTIN_DESCRIPTORS): PickItem[] {
  const out: PickItem[] = [];
  const add = (label: string, src: string, group: string, needsInput = src.includes("…"), also?: string): void => {
    out.push({ label, src, group, needsInput, ...(also ? { also } : {}) });
  };
  const places = [
    ...(station?.locals.map((f) => ({ src: `local.${f.name}`, ty: f.typeSrc, group: tr("This screen's values") })) ?? []),
    ...view.globals.map((f) => ({ src: `global.${f.name}`, ty: f.typeSrc, group: tr("App values") })),
  ];
  for (const s of view.stations) if (s.name !== station?.name) add(tr("Go to the {1} screen", nameWords(s.name)), `goto ${s.name}`, tr("Screens"));
  add(tr("Show a message"), 'toast.info("…")', tr("Messages and sounds"));
  add(tr("Show good news"), 'toast.success("…")', tr("Messages and sounds"));
  add(tr("Show a problem"), 'toast.error("…")', tr("Messages and sounds"));
  out.push(...alertChoices());
  const hideable = hideableWidgets(station, catalog);
  if (hideable.length > 0) {
    const words = [
      "show",
      "hide",
      "toggle",
      "visible",
      "visibility",
      "button",
      "widget",
      "panel",
      ...hideable.flatMap((w) => {
        const text = w.props.find((p) => p.name === "text" || p.name === "label" || p.name === "title")?.exprSrc;
        return [w.id ?? "", text ? text.replace(/^"|"$/g, "") : ""];
      }),
    ]
      .filter(Boolean)
      .join(" ")
      .toLowerCase();
    add(tr("Hide a button or widget…"), "….hide()", tr("On screen"), true, words);
    add(tr("Show a button or widget…"), "….show()", tr("On screen"), true, words);
    add(tr("Show or hide a button or widget…"), "….toggle()", tr("On screen"), true, words);
  }
  for (const w of eachWidget(station?.widgets ?? [])) {
    if (!w.id) continue;
    for (const a of Object.keys(catalog.widgets[w.kind]?.actions ?? {})) {
      if (a === "show" || a === "hide" || a === "toggle") continue;
      const noun = nounWords(w.id, w.kind, catalog);
      const says = w.kind === "StatusBanner" ? BANNER_WORDS[a] : undefined;
      if (says) add(tr(says[1], noun), `${w.id}.${a}("…")`, tr("Messages and sounds"));
      else add(ACTION_WORDS[a]!.replace("{1}", noun), `${w.id}.${a}()`, tr("On screen"));
    }
  }
  for (const cue of BUILTIN_ENUMS["Cue"]!) add(tr("Play the {1} sound", tr(cue)), `audio.play(Cue.${cue})`, tr("Messages and sounds"));
  for (const p of places) {
    add(tr("Set {1} to…", placeNoun(p.src)), `set ${p.src} = …`, p.group);
    if (p.ty === "Int" || p.ty === "Float") add(tr("Add to {1}…", placeNoun(p.src)), `set ${p.src} += …`, p.group);
  }
  for (const p of places) add(tr("Put {1} back to how it started", placeNoun(p.src)), `reset ${p.src}`, p.group);
  const behaviors = [...(station?.behaviors ?? []), ...view.behaviors];
  for (const b of behaviors) {
    for (const [a, d] of Object.entries(catalog.behaviors[b.kind]?.actions ?? {})) {
      // Saving a record says by itself what went wrong (A-82); other answers need their own steps.
      const alone = a === "add" || a === "export";
      if (d.async && /^Result|\?$/.test(d.return_ty) && !alone) continue;
      const args = d.args.filter((x) => !x.optional).map(() => "…").join(", ");
      const verb = a.replace(/_/g, " ");
      const noun = nounWords(b.name, b.kind, catalog);
      const words = ACTION_WORDS[a] ?? `${verb[0]!.toUpperCase()}${verb.slice(1)} {1}`;
      add(words.replace("{1}", noun), `${d.async ? "await " : ""}${b.name}.${a}(${args})`, tr("Devices and timers"));
    }
  }
  add(tr("Wait a moment…"), "wait …", tr("More"));
  add(tr("Stop here"), "stop", tr("More"));
  add(tr("Write a line in the log"), 'log.info("…")', tr("More"));
  add(tr("Write a warning in the log"), 'log.warn("…")', tr("More"));
  add(tr("Write an error in the log"), 'log.error("…")', tr("More"));
  add(tr("Write a detail in the log (debug)"), 'log.debug("…")', tr("More"));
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
  /** For `missing` of a `LockPanel`: the panel (`the lot panel`). */
  readonly panel?: string;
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
  // `name` is the label of the first empty field, for a message such as "Fill in {name} first".
  if (s.panel) return [
    { label: tr("something is missing in {1}", s.panel), src: `${x} is Some(name)` },
    { label: tr("nothing is missing in {1}", s.panel), src: `${x} == none` },
  ];
  if (ty.endsWith("?")) return [
    { label: tr("{1} has a value", w), src: `${x} != none` },
    { label: tr("{1} has no value", w), src: `${x} == none` },
  ];
  if (ty === "Bool" && s.state) return [
    { label: tr("{1} is {2}", w, s.state), src: x },
    { label: s.state === tr("shown") ? tr("{1} is hidden", w) : tr("{1} is not {2}", w, s.state), src: `not ${x}` },
  ];
  if (ty === "Bool") return [
    { label: tr("{1} is on (true)", w), src: x },
    { label: tr("{1} is off (false)", w), src: `not ${x}` },
  ];
  if (ty === "String") return [
    { label: tr("{1} is empty", w), src: `${x} == ""` },
    { label: tr("{1} is not empty", w), src: `${x} != ""` },
    { label: tr("{1} is exactly…", w), src: `${x} == "…"` },
    { label: tr("{1} contains…", w), src: `contains(${x}, "…")` },
    { label: tr("{1} starts with…", w), src: `starts_with(${x}, "…")` },
    { label: tr("{1} looks like… (SN-*)", w), src: `like(${x}, "…")` },
    { label: tr("{1} fits a pattern…", w), src: `matches(${x}, "…")` },
  ];
  if (ty === "Int" || ty === "Float" || ty === "Duration") return [
    { label: tr("{1} is more than…", w), src: `${x} > …` },
    { label: tr("{1} is less than…", w), src: `${x} < …` },
    { label: tr("{1} equals…", w), src: `${x} == …` },
  ];
  if (ty === "Key") return [{ label: tr("{1} is… (for example F12)", w), src: `${x} == Key.…` }];
  if (ty.startsWith("List<")) return [
    { label: tr("{1} is empty", w), src: `len(${x}) == 0` },
    { label: tr("{1} has items", w), src: `len(${x}) > 0` },
  ];
  const variants = enumVariants(view, ty);
  if (variants) {
    return variants.length <= 8
      ? variants.map((v) => ({ label: tr("{1} is {2}", w, v), src: `${x} == ${ty}.${v}` }))
      : [{ label: tr("{1} is…", w), src: `${x} == ${ty}.…` }];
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
      const label = tr("If {1}", t.label);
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
  for (const b of given) subjects.push({ src: b.name, words: tr("the {1}", nameWords(b.name.split(".").at(-1)!)), ty: b.ty, group: tr("From this event") });
  for (const f of station?.locals ?? []) subjects.push({ src: `local.${f.name}`, words: placeNoun(f.name), ty: f.typeSrc, group: tr("This screen's values") });
  for (const f of view.globals) subjects.push({ src: `global.${f.name}`, words: placeNoun(f.name), ty: f.typeSrc, group: tr("App values") });
  for (const b of [...(station?.behaviors ?? []), ...view.behaviors]) {
    for (const [e, d] of Object.entries(catalog.behaviors[b.kind]?.expressions ?? {})) {
      const noun = nounWords(b.name, b.kind, catalog);
      subjects.push(
        d.ty === "Bool"
          ? { src: `${b.name}.${e}`, words: noun, ty: d.ty, group: tr("Devices and timers"), state: tr(nameWords(e)) }
          : { src: `${b.name}.${e}`, words: tr("{1}'s {2}", noun, tr(nameWords(e))), ty: d.ty, group: tr("Devices and timers") },
      );
    }
  }
  for (const w of eachWidget(station?.widgets ?? [])) {
    if (!w.id) continue;
    for (const [e, d] of Object.entries(catalog.widgets[w.kind]?.expressions ?? {})) {
      const noun = nounWords(w.id, w.kind, catalog);
      subjects.push(
        d.ty === "Bool"
          ? { src: `${w.id}.${e}`, words: noun, ty: d.ty, group: tr("On screen"), state: tr(nameWords(e)) }
          : w.kind === "LockPanel" && e === "missing"
            ? { src: `${w.id}.${e}`, words: tr("what is missing in {1}", noun), ty: d.ty, group: tr("On screen"), panel: noun }
            : { src: `${w.id}.${e}`, words: tr("{1}'s {2}", noun, tr(nameWords(e))), ty: d.ty, group: tr("On screen") },
      );
    }
  }
  return subjects;
}

/** `true` if `query` matches a pick item's words or source. */
export function matchesPick(item: PickItem, query: string): boolean {
  const q = query.trim().toLowerCase();
  return !q || item.label.toLowerCase().includes(q) || item.src.toLowerCase().includes(q) || (item.also?.includes(q) ?? false);
}

/** Replaces the `…` placeholders with nothing, leaving the cursor where the first one was. */
export function fillTemplate(src: string): { text: string; cursor: number } {
  const at = src.indexOf("…");
  return { text: src.replace(/…/g, ""), cursor: at < 0 ? src.length : at };
}

/** `log.<level>` in words (A-38). */
const LOG_WORDS: Readonly<Record<string, string>> = {
  info: "Log {1}",
  warn: "Log a warning {1}",
  error: "Log an error {1}",
  debug: "Log a detail {1}",
};
listTexts(Object.values(LOG_WORDS));

const TOAST_WORDS: Readonly<Record<string, string>> = {
  info: "Show message {1}",
  success: "Show success {1}",
  warn: "Show warning {1}",
  error: "Show error {1}",
};
listTexts(Object.values(TOAST_WORDS));

/** One piece of a row's words: a value the author chose stands out from the sentence around it. */
export type WordPart = TextPart;

/**
 * An action row in plain words (A-32), or `null` when it is best read as code (`await` calls with
 * results, anything unusual). Named like the conditions beside it ("Set the message to …"), so
 * fuller than the diagram boxes of `flow.rs::action_words`. `kindOf` gives a device's kind.
 */
export function actionParts(src: string, kindOf: (name: string) => string | undefined = () => undefined): WordPart[] | null {
  const s = src.trim();
  let m: RegExpExecArray | null;
  const plain = (text: string): WordPart[] => [{ text, value: false }];
  if ((m = /^(?:set\s+)?([\w.]+)\s*\+=\s*([\s\S]+)$/.exec(s))) return trParts("Add {1} to {2}", [valueWords(m[2]!)], [placeNoun(m[1]!)]);
  if ((m = /^(?:set\s+)?([\w.]+)\s*-=\s*([\s\S]+)$/.exec(s))) return trParts("Subtract {1} from {2}", [valueWords(m[2]!)], [placeNoun(m[1]!)]);
  if ((m = /^set\s+([\w.]+)\s*=\s*([\s\S]+)$/.exec(s))) return trParts("Set {2} to {1}", [valueWords(m[2]!)], [placeNoun(m[1]!)]);
  if ((m = /^reset\s+([\w.]+)$/.exec(s))) return plain(tr("Put {1} back to how it started", placeNoun(m[1]!)));
  if ((m = /^goto\s+(\w+)$/.exec(s))) return trParts("Go to the {1} screen", [nameWords(m[1]!)]);
  const popup = alertParts(s);
  if (popup) return popup;
  if (s === "stop") return plain(tr("Stop here"));
  if ((m = /^wait\s+(.+)$/.exec(s))) return trParts("Wait {1}", [timeWords(m[1]!.trim())]);
  if ((m = /^toast\.(info|success|warn|error)\(([\s\S]*)\)$/.exec(s))) return trParts(TOAST_WORDS[m[1]!]!, [m[2]!.trim()]);
  if ((m = /^audio\.play\(Cue\.(\w+)\)$/.exec(s))) return trParts("Play the {1} sound", [tr(m[1]!)]);
  if ((m = /^log\.(info|warn|error|debug)\(([\s\S]*)\)$/.exec(s))) return trParts(LOG_WORDS[m[1]!]!, [m[2]!.trim()]);
  if ((m = /^(\w+)\.(info|ok|warn|fail)\(([\s\S]*)\)$/.exec(s))) return trParts(BANNER_WORDS[m[2]!]![0], [m[3]!.trim()], [nounWords(m[1]!, kindOf(m[1]!))]);
  if ((m = /^await\s+(\w+)\.(add|export)\(/.exec(s)) && kindOf(m[1]!) === "RecordStore") {
    return plain(m[2] === "add" ? tr("Save a record in {1}", nameWords(m[1]!)) : tr("Export {1} to a file", nameWords(m[1]!)));
  }
  if ((m = /^let\s+(\w+)\s*=\s*await\s+(\w+)\.find\(([\s\S]*)\)$/.exec(s))) {
    return trParts("Look for {1} in {2}, kept as “{3}”", [valueWords(m[3]!.split(/,\s*/).slice(1).join(", "))], [nameWords(m[2]!), nameWords(m[1]!)]);
  }
  if ((m = LET_RECORD.exec(s))) {
    const fields = recordNames(m[2]!);
    if (fields.length > 0) return trParts("Keep {1} together as “{2}”", [fields.map(nameWords).join(", ")], [nameWords(m[1]!)]);
  }
  if ((m = LET.exec(s))) return trParts("Keep {1} as “{2}”", [valueWords(m[2]!)], [nameWords(m[1]!)]);
  if ((m = /^audio\.play\(if ([\s\S]+) then Cue\.(\w+) else Cue\.(\w+)\)$/.exec(s))) {
    const cond = m[1]!
      .trim()
      .split(" != ")
      .map((side) => side.split(" == ").reduce((a, b) => tr("{1} is {2}", a, b)))
      .reduce((a, b) => tr("{1} is not {2}", a, b));
    return trParts("Play the {1} sound if {3}, otherwise the {2} sound", [tr(m[2]!), tr(m[3]!)], [cond]);
  }
  if ((m = /^(?:(?:let\s+_\w*\s*=\s*)?await\s+)?(\w+)\.(\w+)\(\s*\)$/.exec(s))) {
    const words = ACTION_WORDS[m[2]!];
    if (words) return plain(words.replace("{1}", nounWords(m[1]!, kindOf(m[1]!))));
  }
  return null;
}

/** `{ serial: local.serial, … }` → its field names. */
const recordNames = (src: string): string[] =>
  splitArgs(src.slice(1, -1)).flatMap((f) => /^(\w+)\s*(?::|$)/.exec(f)?.[1] ?? []);
/** `let entry = { … }` */
const LET_RECORD = /^let\s+(\w+)\s*=\s*(\{[\s\S]*\})$/;

/** `let name = value` on one line, that waits for nothing. */
export const LET = /^let\s+(\w+)\s*=(?!\s*await\b)\s*([^\n]+)$/;

/** {@link actionParts} as one text. */
export function describeAction(src: string, kindOf?: (name: string) => string | undefined): string | null {
  return actionParts(src, kindOf)?.map((p) => p.text).join("") ?? null;
}

/** A value as read aloud: `local.badge` → `the badge`, `true` → `yes`; anything longer as written. */
export function valueWords(src: string): string {
  const v = src.trim();
  if (v === "true") return tr("yes");
  if (v === "false") return tr("no");
  if (v === "none") return tr("nothing");
  if (/^(local|global|config)\.\w+$/.test(v)) return placeNoun(v);
  const choice = /^([A-Z]\w*)\.([A-Z]\w*)$/.exec(v);
  if (!choice) return timeWords(v);
  return BUILTIN_ENUMS[choice[1]!]?.includes(choice[2]!) ? tr(choice[2]!) : nameWords(choice[2]!);
}

const UNIT_WORDS: Readonly<Record<string, readonly [one: string, many: string]>> = {
  ms: ["1 millisecond", "{1} milliseconds"],
  s: ["1 second", "{1} seconds"],
  m: ["1 minute", "{1} minutes"],
  h: ["1 hour", "{1} hours"],
};
listTexts(Object.values(UNIT_WORDS).flat());

/** `3s` → `3 seconds`. */
function timeWords(src: string): string {
  const m = /^(\d+)(ms|s|m|h)$/.exec(src);
  return m ? tr(UNIT_WORDS[m[2]!]![m[1] === "1" ? 0 : 1], m[1]!) : placeWord(src);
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
export const FILE_WORDS: Readonly<Record<string, string>> = texts("all", {
  read: "Read a file with {1}",
  read_text: "Read the text of a file in {1}",
  save: "Save a copy of a file in {1}",
  save_text: "Save text as a file in {1}",
  add_line: "Add a line to a file in {1}",
  make_folder: "Make a new folder in {1}",
  refresh: "Look for new files in {1}",
});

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
    if (view.apis.some((a) => a.name === obj)) return tr("Ask {1} for “{2}”", obj, nameWords(name));
    if (name === "add") return tr("Save a record in {1}", nameWords(obj));
    if (name === "export") return tr("Export {1} to a file", nameWords(obj));
    if (name === "find") return tr("Look for a record in {1}", nameWords(obj));
    const file = FILE_WORDS[name];
    if (file) return file.replace("{1}", nounWords(obj, kindOfName(view, obj)));
    return `${nameWords(obj)}: “${nameWords(name)}”`;
  }
  m = /^match\s+([\w.]+)$/.exec(s);
  if (m) return tr("Look at {1}", placeNoun(m[1]!));
  m = /^for\s+(\w+)\s+in\s+([\w.]+)$/.exec(s);
  return m ? tr("For each “{1}” in {2}", m[1]!, placeNoun(m[2]!)) : s;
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
  const kept = (n: string | undefined): string => (n && !n.startsWith("_") ? tr(" (“{1}” is the answer)", n) : "");
  if ((m = /^Ok(?:\(\s*(\w+)?\s*\))?$/.exec(p))) return tr("If it worked{1}", kept(m[1]));
  if (/^Err\(\s*Timeout\s*\)$/.test(p)) return tr("If it took too long");
  if (/^Err\(\s*Network\(.*\)\s*\)$/.test(p)) return tr("If there is no connection");
  if (/^Err\(\s*Denied\(.*\)\s*\)$/.test(p)) return tr("If it is not allowed");
  if (/^Err\(\s*Decode\(.*\)\s*\)$/.test(p)) return tr("If the answer makes no sense");
  if ((m = /^Err\(\s*Status\(\s*(\d+)\s*,.*\)\s*\)$/.exec(p))) {
    const status = HTTP_STATUS_WORDS[Number(m[1])];
    return status ? tr("If the server says {1} ({2})", m[1]!, tr(status)) : tr("If the server says {1}", m[1]!);
  }
  if (/^Err\(\s*Status\(.*\)\s*\)$/.test(p)) return tr("If the server says no");
  if (/^Err(?:\(\s*\w*\s*\))?$/.test(p)) return afterErr ? tr("If anything else goes wrong") : tr("If something goes wrong");
  if (/^Err\(\s*NotFound\(.*\)\s*\)$/.test(p)) return tr("If the file is not there");
  if (/^Err\(\s*Permission\(.*\)\s*\)$/.test(p)) return tr("If the file may not be opened");
  if (/^Err\(\s*TooLarge\(.*\)\s*\)$/.test(p)) return tr("If the file is too large");
  if (/^Err\(\s*Io\(.*\)\s*\)$/.test(p)) return tr("If the disk has a problem");
  if ((m = /^Some\(\s*(\w+)\s*\)$/.exec(p))) return m[1]!.startsWith("_") ? tr("If there is one") : tr("If there is one (called “{1}”)", m[1]!);
  if (/^(none|None)$/.test(p)) return tr("If there is none");
  if (p === "_") return tr("Otherwise");
  if (p === "true") return tr("If yes");
  if (p === "false") return tr("If no");
  if ((m = /^(?:\w+\.)?([A-Z]\w*)$/.exec(p))) return tr("If it is {1}", nameWords(m[1]!));
  if (/^(".*"|-?\d+(\.\d+)?)$/.test(p)) return tr("If it is {1}", p);
  return null;
}

/** A pattern in words without its "If", for a list of them: `it took too long`. */
export function withoutIf(words: string): string {
  const lead = tr("If");
  return words.startsWith(lead) ? words.slice(lead.length).trimStart() : words;
}

const POLICY_WORDS: Readonly<Record<string, { label: string; choice: string; tip: string }>> = texts("all", {
  drop_if_busy: { label: "If busy: ignore", choice: "Ignore it", tip: "While this event is still running, new triggers are ignored (drop_if_busy)" },
  cancel_previous: { label: "If busy: restart", choice: "Stop and start over", tip: "A new trigger stops the running one and starts over (cancel_previous)" },
  queue: { label: "If busy: wait in line", choice: "Wait in line", tip: "New triggers wait and run one after another (queue)" },
});

/** Concurrency policy in plain words, with the source name in the tooltip. */
export function policyWords(policy: string): { label: string; choice: string; tip: string } {
  return POLICY_WORDS[policy] ?? { label: policy, choice: policy, tip: policy };
}
