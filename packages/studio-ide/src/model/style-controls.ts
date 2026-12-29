/**
 * Visual controls for widget settings in the Inspector (A-45): which settings get a row of
 * buttons (a look, a colour, a size, a direction, an alignment) or spacing presets in place of a
 * bare text field. The text field stays for any other value. Pure: no DOM.
 */
import { texts, tr } from "../i18n/index.js";
import { BUILTIN_DESCRIPTORS } from "@gembarq/ir-types";
import { BUILTIN_ENUMS } from "./catalog.js";
import { propFormat } from "./own-look.js";
import { PATTERN_PRESETS } from "./patterns.js";

/** One button of a choice control. */
export interface StyleOption {
  /** Short word on the button. */
  readonly label: string;
  /** Source written when it is picked. */
  readonly src: string;
  /** Glyph drawn before the label, if any. */
  readonly glyph?: string;
}

/**
 * How a setting is edited:
 * - `choice`: a row of buttons; `look` says how each button previews its value.
 * - `space`: pixel presets for gaps and padding.
 * - `list`: a drop-down (ready-made input patterns).
 */
export type StyleControl =
  | { readonly kind: "choice"; readonly look: "variant" | "tone" | "size" | "plain"; readonly options: readonly StyleOption[] }
  | { readonly kind: "space"; readonly options: readonly StyleOption[] }
  | { readonly kind: "list"; readonly options: readonly StyleOption[] };

const SPACE = [0, 4, 8, 12, 16, 24, 32];

const ALIGN: readonly StyleOption[] = texts(["label"], [
  { label: "Start", src: '"flex-start"', glyph: "⇤" },
  { label: "Center", src: '"center"', glyph: "↔" },
  { label: "End", src: '"flex-end"', glyph: "⇥" },
  { label: "Stretch", src: '"stretch"', glyph: "⟷" },
]);

const JUSTIFY: readonly StyleOption[] = texts(["label"], [
  { label: "Start", src: '"flex-start"', glyph: "⇤" },
  { label: "Center", src: '"center"', glyph: "↔" },
  { label: "End", src: '"flex-end"', glyph: "⇥" },
  { label: "Spread", src: '"space-between"', glyph: "⇹" },
]);

const TEXT_ALIGN: readonly StyleOption[] = texts(["label"], [
  { label: "Left", src: '"left"', glyph: "⇤" },
  { label: "Center", src: '"center"', glyph: "↔" },
  { label: "Right", src: '"right"', glyph: "⇥" },
]);

/** Which files a folder shows (A-60). */
const FILE_PATTERNS: readonly StyleOption[] = texts(["label"], [
  { label: "CSV files", src: '"*.csv"' },
  { label: "Logs and text", src: '"*.log;*.txt"' },
  { label: "Logs, text and CSV", src: '"*.log;*.txt;*.csv"' },
  { label: "PDF files", src: '"*.pdf"' },
]);

const SIGNS: Readonly<Record<string, string>> = texts("all", { ",": "Comma", ";": "Semicolon", "|": "Bar" });

/** Words for values that say too little on their own. */
const VALUE_WORDS: Readonly<Record<string, string>> = texts("all", {
  "picture_at.only": "No words",
  "picture_at.fill": "Whole button",
  "fit.whole": "All of it",
  "fit.fill": "Fill the space",
  "frame.line": "Line",
  "frame.raised": "Shadow",
  "frame.none": "Nothing",
  "when_away.fail": "Tell the app",
  "when_away.keep": "Keep it and send it later",
  "new_folder.none": "Never",
  "new_folder.day": "Every day",
  "new_folder.month": "Every month",
  "new_folder.year": "Every year",
  "motion.none": "Instant",
  "motion.fast": "Fast",
  "motion.normal": "Normal",
  "motion.slow": "Slow",
});

function wordFor(value: string): string {
  return SIGNS[value] ?? tr(value.charAt(0).toUpperCase() + value.slice(1));
}

/** The visual control for setting `name` of type `ty` on a `kind` widget, or `null` for a text field only. */
export function styleControl(name: string, ty: string | undefined, kind?: string): StyleControl | null {
  if (name === "pattern" && (kind === "Folder" || kind === "FileWatcher")) return { kind: "list", options: FILE_PATTERNS };
  if (name === "pattern") return { kind: "list", options: PATTERN_PRESETS };
  const bare = (ty ?? "").replace(/^Expr<(.*)>$/, "$1");
  if (kind === "Flex" && name === "direction") {
    return {
      kind: "choice",
      look: "plain",
      options: [
        { label: tr("Side by side"), src: '"row"', glyph: "⇆" },
        { label: tr("Stacked"), src: '"column"', glyph: "⇅" },
      ],
    };
  }
  if (kind === "Flex" && name === "align") return { kind: "choice", look: "plain", options: ALIGN };
  if ((kind === "Text" || kind === "Heading" || kind === "Column") && name === "align") return { kind: "choice", look: "plain", options: TEXT_ALIGN };
  if (kind === "Flex" && name === "justify") return { kind: "choice", look: "plain", options: JUSTIFY };
  if ((name === "gap" || name === "padding") && bare === "Int") {
    return { kind: "space", options: SPACE.map((n) => ({ label: String(n), src: String(n) })) };
  }
  if (kind === "Heading" && name === "level") {
    return { kind: "choice", look: "plain", options: [1, 2, 3, 4].map((n) => ({ label: `H${n}`, src: String(n) })) };
  }
  if (kind === "Grid" && name === "cols") {
    return { kind: "choice", look: "plain", options: [1, 2, 3, 4, 6, 12].map((n) => ({ label: String(n), src: String(n) })) };
  }
  if (bare === "Bool") {
    return { kind: "choice", look: "plain", options: [{ label: tr("Yes"), src: "true" }, { label: tr("No"), src: "false" }] };
  }
  // These have a picker of their own.
  if (propFormat(kind, name)) return null;
  const listed = kind ? (BUILTIN_DESCRIPTORS.widgets[kind] ?? BUILTIN_DESCRIPTORS.behaviors[kind])?.props[name]?.values : undefined;
  if (listed) return { kind: "choice", look: "plain", options: listed.map((v) => ({ label: VALUE_WORDS[`${name}.${v}`] ?? wordFor(v), src: `"${v}"` })) };
  const values = BUILTIN_ENUMS[bare];
  if (values) {
    const look = bare === "Variant" ? "variant" : bare === "Tone" ? "tone" : bare === "Size" ? "size" : "plain";
    return { kind: "choice", look, options: values.map((v) => ({ label: v, src: `${bare}.${v}` })) };
  }
  return null;
}
