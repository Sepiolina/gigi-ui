/**
 * Easy starts (A-53): a new app that opens on a ready-made screen, a blank screen filled in one
 * click, and pieces that come ready to use: a button has a name events can use, a text box
 * keeps what is typed.
 */
import { texts } from "../i18n/index.js";
import type { BehaviorSpec, StateFieldSpec, StationView, ViewModel, WidgetSpec, WidgetView } from "@gembarq/ir-types/edit";
import { eachWidget } from "./catalog.js";
import { behaviorsOf } from "./folders.js";
import { cleanAppName } from "./project.js";
import { freeName, instantiate, type ScreenTemplate } from "./templates.js";

/** Pieces offered on a blank screen, most useful first. */
export const FIRST_PIECES: readonly string[] = ["Button", "Heading", "Text", "TextInput", "StatusBanner"];

/** Names given to new pieces an event can start from (`button`, then `button2`). */
const PIECE_NAMES: Readonly<Record<string, string>> = {
  Button: "button",
  TextInput: "text_box",
  NumberInput: "number_box",
  Select: "dropdown",
  Toggle: "switch",
  DataTable: "table",
  FileDropZone: "drop_zone",
  Tabs: "tabs",
  StatusBanner: "banner",
  LockPanel: "values_panel",
  Popup: "popup",
  PdfView: "pdf_viewer",
  FileList: "files",
  FileField: "file_box",
  FolderField: "folder_box",
  FileView: "file_viewer",
};

/** The value an input keeps, by widget kind: its type and what it starts as. */
const INPUT_VALUES: Readonly<Record<string, { readonly typeSrc: string; readonly initSrc: string; readonly label: string }>> = {
  TextInput: { typeSrc: "String", initSrc: '""', label: "Text box" },
  NumberInput: { typeSrc: "Float", initSrc: "0.0", label: "Number box" },
  Toggle: { typeSrc: "Bool", initSrc: "false", label: "Switch" },
  FileField: { typeSrc: "File?", initSrc: "none", label: "File" },
};

/** What new boxes are called until the author names them. */
const STARTING_TITLES: Readonly<Record<string, string>> = { LockPanel: "Values", Popup: "Popup" };

/** Source of a new app whose only screen is `t`. */
export function starterAppSource(t: ScreenTemplate, name: string = t.app): string {
  const { source, station } = instantiate(t, { stations: [], types: [], enums: [] });
  return `app "${cleanAppName(name) || "New App"}" version "0.1.0" start ${station}\n\n${source}`;
}

/** Whether a screen has nothing in it yet, so a ready-made one can take its place. */
export function isBlank(s: StationView): boolean {
  return s.widgets.length === 0 && s.locals.length === 0 && s.behaviors.length === 0 && s.events.length === 0;
}

/** `text` with the blank screen `s` replaced by the template, under the name it already has. */
export function fillScreen(text: string, view: Pick<ViewModel, "stations" | "types" | "enums">, s: StationView, t: ScreenTemplate): string {
  const { source } = instantiate(t, view, s.name);
  return `${text.slice(0, s.span.from)}${source.trimEnd()}${text.slice(s.span.to)}`;
}

/** Names already used on a screen or by the app, which a new piece must not take. */
/** Names in use on a screen: its pieces, and the values, devices and timers it can see. */
export function namesTaken(view: ViewModel, s: StationView): Set<string> {
  return new Set([
    ...eachWidget(s.widgets).flatMap((w) => (w.id ? [w.id] : [])),
    ...[...s.behaviors, ...view.behaviors, ...s.locals, ...view.globals].map((x) => x.name),
  ]);
}

/** A free name for a piece of `kind`, or `null` for kinds no event starts from. */
export function pieceName(kind: string, view: ViewModel, s: StationView): string | null {
  const base = PIECE_NAMES[kind];
  return base ? freeName(base, namesTaken(view, s)) : null;
}

/** Auto-names an existing widget from its plain label/text when possible, else its kind. */
export function widgetAutoName(w: WidgetView, view: ViewModel, s: StationView): string {
  const prop = wordsProp(w.kind);
  const src = prop ? w.props.find((p) => p.name === prop)?.exprSrc : undefined;
  const plain = src ? plainWords(src) : null;
  const slug = plain
    ? plain
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "_")
        .replace(/^[^a-z]+/, "")
        .replace(/_+$/, "")
        .slice(0, 24)
        .replace(/_+$/, "")
    : "";
  const base = slug || PIECE_NAMES[w.kind] || w.kind.toLowerCase();
  return freeName(base, namesTaken(view, s));
}

/** A new piece with what it needs to work at once: a value to keep, a folder to look in. */
export interface ReadyPiece {
  readonly widget: WidgetSpec;
  readonly field: StateFieldSpec | null;
  readonly behavior?: BehaviorSpec;
}

/** A file piece (A-60), tied to a folder and to the picked file of the screen, both made if missing. */
function filePiece(spec: WidgetSpec, name: string, view: ViewModel, s: StationView): ReadyPiece {
  const taken = namesTaken(view, s);
  taken.add(name);
  const props = [...(spec.props ?? [])].filter((p) => !["folder", "bind", "file"].includes(p.name));
  let field: StateFieldSpec | null = null;
  let behavior: BehaviorSpec | undefined;
  if (spec.kind === "FolderField") props.unshift({ name: "label", exprSrc: '"Folder"' });
  if (spec.kind !== "FileView") {
    let folder = behaviorsOf(view, s, "Folder")[0]?.name;
    if (!folder) {
      folder = freeName("logs", taken);
      taken.add(folder);
      behavior = { kind: "Folder", name: folder, props: [{ name: "folder", exprSrc: '"logs"' }] };
    }
    props.unshift({ name: "folder", exprSrc: folder });
  }
  if (spec.kind !== "FolderField") {
    // A list and a viewer on one screen share the file, so picking one shows it.
    const used = spec.kind === "FileList" ? new Set(eachWidget(s.widgets).filter((w) => w.kind === "FileList").flatMap((w) => w.props.filter((p) => p.name === "bind").map((p) => p.exprSrc))) : new Set<string>();
    let src = s.locals.filter((f) => f.typeSrc.replace(/\s/g, "") === "File?").map((f) => `local.${f.name}`).find((x) => !used.has(x));
    if (!src) {
      const file = freeName("file", taken);
      src = `local.${file}`;
      field = { name: file, typeSrc: "File?", initSrc: "none" };
    }
    props.push({ name: spec.kind === "FileView" ? "file" : "bind", exprSrc: src });
  }
  return { widget: { ...spec, id: name, props }, field, ...(behavior ? { behavior } : {}) };
}

/** A new piece ready to insert, and what to add with it so that it works. */
export function readyPiece(spec: WidgetSpec, view: ViewModel, s: StationView): ReadyPiece {
  const name = spec.id ? null : pieceName(spec.kind, view, s);
  if (!name) return { widget: spec, field: null };
  if (spec.kind === "FileList" || spec.kind === "FolderField" || spec.kind === "FileView") return filePiece(spec, name, view, s);
  const value = INPUT_VALUES[spec.kind];
  const title = STARTING_TITLES[spec.kind];
  if (title) return { widget: { ...spec, id: name, props: [{ name: "title", exprSrc: wordsSrc(title) }, ...(spec.props ?? [])] }, field: null };
  if (!value) return { widget: { ...spec, id: name }, field: null };
  const own = (spec.props ?? []).filter((p) => p.name !== "label" && p.name !== "bind");
  return {
    widget: { ...spec, id: name, props: [{ name: "label", exprSrc: `"${value.label}"` }, { name: "bind", exprSrc: `local.${name}` }, ...own] },
    field: { name, typeSrc: value.typeSrc, initSrc: value.initSrc },
  };
}

/** How many of a grid's 12 columns a new piece takes; without this it would get just one. */
const PIECE_SPAN: Readonly<Record<string, number>> = { Button: 4, Badge: 4, Toggle: 4, TextInput: 6, NumberInput: 6, Select: 6, FileField: 6 };

/** `spec` with a width that suits it, for a piece put in a grid. */
export function withSpan(spec: WidgetSpec): WidgetSpec {
  const props = spec.props ?? [];
  if (props.some((p) => p.name === "span")) return spec;
  return { ...spec, props: [...props, { name: "span", exprSrc: String(PIECE_SPAN[spec.kind] ?? 12) }] };
}

/** The grid that holds the first piece of a blank screen, so later ones line up below it. */
export function firstGrid(child: WidgetSpec): WidgetSpec {
  return {
    kind: "Grid",
    props: [
      { name: "gap", exprSrc: "16" },
      { name: "padding", exprSrc: "32" },
    ],
    children: [withSpan(child)],
  };
}

/** The setting that holds the words of a piece (what the quick bar edits), if it has one. */
export function wordsProp(kind: string): "text" | "label" | "title" | null {
  switch (kind) {
    case "Heading":
    case "Text":
    case "StatusBanner":
    case "Badge":
    case "Button":
      return "text";
    case "TextInput":
    case "NumberInput":
    case "Select":
    case "Toggle":
    case "FileField":
    case "FolderField":
      return "label";
    case "Panel":
    case "LockPanel":
    case "Popup":
      return "title";
    default:
      return null;
  }
}

/** What the quick bar calls the event of a piece, and the trigger it adds. */
export const MAIN_TRIGGER: Readonly<Record<string, { readonly trigger: string; readonly binders: string; readonly label: string }>> = texts(["label"], {
  Button: { trigger: "click", binders: "", label: "When pressed…" },
  TextInput: { trigger: "submit", binders: "(value)", label: "When Enter is pressed…" },
  NumberInput: { trigger: "submit", binders: "(value)", label: "When Enter is pressed…" },
  Select: { trigger: "changed", binders: "(value)", label: "When it changes…" },
  Toggle: { trigger: "changed", binders: "(value)", label: "When it changes…" },
  DataTable: { trigger: "row_selected", binders: "(row)", label: "When a row is picked…" },
  LockPanel: { trigger: "locked", binders: "", label: "When locked…" },
  Popup: { trigger: "shown", binders: "", label: "When it opens…" },
  FileList: { trigger: "picked", binders: "(file)", label: "When a file is picked…" },
  FileField: { trigger: "picked", binders: "(file)", label: "When a file is picked…" },
  FileDropZone: { trigger: "dropped", binders: "(files)", label: "When files are dropped…" },
});

/** The event of `s` that starts when `w` is used, if there is one. */
export function eventOf(s: StationView, w: WidgetView): StationView["events"][number] | null {
  const t = MAIN_TRIGGER[w.kind];
  if (!t || !w.id) return null;
  const re = new RegExp(`^${w.id}\\.${t.trigger}\\b`);
  return s.events.find((e) => re.test(e.triggerSrc)) ?? null;
}

/** `text` with `#name` written on the widget `w`. */
export function withPieceName(text: string, w: WidgetView, name: string): string {
  const at = w.span.from + w.kind.length;
  return `${text.slice(0, at)}#${name}${text.slice(at)}`;
}

/** The words in a plain text (`"Add one"` → `Add one`), or `null` when it is worked out from values. */
export function plainWords(src: string): string | null {
  const m = /^"((?:[^"\\{}]|\\.|\{\{|\}\})*)"$/.exec(src.trim());
  return m ? m[1]!.replace(/\\(.)|\{\{|\}\}/g, (all, esc?: string) => esc ?? all[0]!) : null;
}

/** Source of a plain text; braces are doubled so nothing in it is read as a value. */
export function wordsSrc(words: string): string {
  return `"${words.replace(/["\\]/g, "\\$&").replace(/[{}]/g, "$&$&")}"`;
}
