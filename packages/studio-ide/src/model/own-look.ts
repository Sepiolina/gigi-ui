/**
 * Colours, icons and corners of the author's own (A-70), as Studio offers them. The icons and the
 * corners come from the compiler's catalog. Pure: no DOM.
 */
import { listTexts, texts, tr } from "../i18n/index.js";
import { BUILTIN_DESCRIPTORS, type IconDescriptor, type PropDescriptor } from "@gembarq/ir-types";
import type { ViewModel, WidgetView } from "@gembarq/ir-types/edit";
import { plainWords } from "./starters.js";

/** Colours that are easy to tell apart, for authors without one of their own in mind. `tone`: a `Tone` looks much the same. */
export const READY_COLORS: readonly { readonly label: string; readonly color: string; readonly tone?: boolean }[] = texts(["label"], [
  { label: "Red", color: "#dc2626", tone: true },
  { label: "Orange", color: "#ea580c", tone: true },
  { label: "Amber", color: "#f59e0b", tone: true },
  { label: "Yellow", color: "#facc15" },
  { label: "Lime", color: "#84cc16" },
  { label: "Green", color: "#16a34a", tone: true },
  { label: "Teal", color: "#0d9488", tone: true },
  { label: "Sky blue", color: "#0ea5e9" },
  { label: "Blue", color: "#2563eb", tone: true },
  { label: "Violet", color: "#7c3aed", tone: true },
  { label: "Pink", color: "#db2777", tone: true },
  { label: "Brown", color: "#92400e" },
  { label: "Slate", color: "#475569" },
  { label: "Black", color: "#111827" },
]);

const CORNER_LABEL: Readonly<Record<string, string>> = texts("all", { square: "Square", soft: "Soft", round: "Round" });

/** How round the corners of an app can be. */
export const CORNERS: readonly { readonly id: string; readonly label: string; readonly radius: number }[] = BUILTIN_DESCRIPTORS.corners.map((c) => ({
  id: c.id,
  radius: c.radius,
  get label() {
    return CORNER_LABEL[c.id] ?? c.id;
  },
}));

/** How the window of an app opens on the client PC (A-80). */
export const WINDOWS: readonly { readonly id: string; readonly label: string; readonly doc: string }[] = BUILTIN_DESCRIPTORS.windows.map((w) => ({
  id: w.id,
  get label() {
    return tr(w.label);
  },
  get doc() {
    return tr(w.doc);
  },
}));
listTexts(BUILTIN_DESCRIPTORS.windows.flatMap((w) => [w.label, w.doc]));

const icons = BUILTIN_DESCRIPTORS.icons;
const capital = (name: string): string => name.charAt(0).toUpperCase() + name.slice(1);
listTexts(icons.map((i) => capital(i.name)));

/** An icon's name for the author: `print` → `Print`. */
export function iconLabel(name: string): string {
  return tr(capital(name));
}

export function iconNamed(name: string | null | undefined): IconDescriptor | undefined {
  return icons.find((i) => i.name === name);
}

/** Icons that `query` finds by name, also in the author's language, or by what they stand for. */
export function findIcons(query: string): readonly IconDescriptor[] {
  const q = query.trim().toLowerCase();
  return q === "" ? icons : icons.filter((i) => `${i.name} ${i.words} ${iconLabel(i.name)}`.toLowerCase().includes(q));
}

/** What a setting of a widget holds, from its descriptor: a colour, an icon, a picture or a PDF. */
export function propFormat(kind: string | undefined, prop: string): PropDescriptor["format"] {
  return kind === undefined ? undefined : BUILTIN_DESCRIPTORS.widgets[kind]?.props[prop]?.format;
}

/** Colours of the author's own in the app, most used first. */
export function usedColors(view: ViewModel): string[] {
  const count = new Map<string, number>();
  const add = (color: string | null | undefined): void => {
    if (color && /^#[0-9a-f]{6}$/i.test(color)) count.set(color.toLowerCase(), (count.get(color.toLowerCase()) ?? 0) + 1);
  };
  const walk = (list: readonly WidgetView[]): void => {
    for (const w of list) {
      for (const p of w.props) if (propFormat(w.kind, p.name) === "color" && p.exprSrc !== null) add(plainWords(p.exprSrc));
      walk(w.children);
    }
  };
  add(view.app?.color);
  for (const s of view.stations) walk(s.widgets);
  return [...count].sort((a, b) => b[1] - a[1]).map(([c]) => c);
}

/** Settings that change how a piece looks, which the Inspector shows under "Style". */
const STYLE_PROPS: ReadonlySet<string> = new Set(["align", "bold", "color", "corners", "fit", "frame", "icon", "motion", "muted", "picture_at", "picture_size", "tone", "variant", "wide"]);

export function isStyleProp(name: string): boolean {
  return STYLE_PROPS.has(name);
}
