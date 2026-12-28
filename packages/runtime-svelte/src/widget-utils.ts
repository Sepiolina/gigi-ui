import { BUILTIN_DESCRIPTORS } from "@gembarq/ir-types";
import {
  formatValue,
  isBuiltinEnumValue,
  isRecordValue,
  type BuiltinText,
  type GembarqRuntime,
  type RuntimeValue,
} from "@gembarq/runtime-core";

/** Says a text of Gembarq itself in the language of the screen (A-68). */
export type Say = (text: BuiltinText, ...values: (string | number)[]) => string;

/** A {@link Say} that is asked again at every change of the screen, `rev`. */
export function speaker(runtime: () => GembarqRuntime, rev: () => number): Say {
  return (text, ...values) => {
    void rev();
    return runtime().say(text, ...values);
  };
}

/** Complete list of all built-in v1 widget kinds rendered by `@gembarq/runtime-svelte`. */
export const SUPPORTED_WIDGETS = [
  "Badge",
  "Button",
  "Column",
  "DataTable",
  "FileDropZone",
  "FileField",
  "FileList",
  "FileView",
  "Flex",
  "FolderField",
  "Grid",
  "Heading",
  "Image",
  "KeyValue",
  "LanguagePicker",
  "LogView",
  "NumberInput",
  "LockPanel",
  "Panel",
  "Popup",
  "PdfView",
  "ProgressBar",
  "Select",
  "Spacer",
  "StatusBanner",
  "Tab",
  "Tabs",
  "Text",
  "TextInput",
  "Toggle",
] as const;

/** Verifies exact 1:1 parity between `SUPPORTED_WIDGETS` and Rust `BUILTIN_DESCRIPTORS.widgets`. */
export function checkWidgetParity(): string[] {
  const expected = Object.keys(BUILTIN_DESCRIPTORS.widgets).sort();
  const actual = [...SUPPORTED_WIDGETS].sort();
  const missing = expected.filter((k) => !actual.includes(k as (typeof SUPPORTED_WIDGETS)[number]));
  const extra = actual.filter((k) => !expected.includes(k));
  return [
    ...missing.map((k) => `missing widget implementation: ${k}`),
    ...extra.map((k) => `extra widget not in descriptors: ${k}`),
  ];
}

/** Extracts lowercase variant name from a built-in enum (`Tone.Success` -> `"success"`, `Size.Giant` -> `"giant"`). */
export function enumVariantLower(val: RuntimeValue | undefined, fallback: string): string {
  if (val === undefined || val === null) return fallback;
  if (isBuiltinEnumValue(val)) return val.variant.toLowerCase();
  if (typeof val === "string") return val.toLowerCase();
  return fallback;
}

/** Converts a `span` prop (`Int` or `{ sm, md?, lg? }`) into CSS custom property style declarations. */
export function spanStyleVars(span: RuntimeValue | undefined): string {
  if (span === undefined || span === null) return "";
  if (typeof span === "number") {
    return `--gembarq-span-sm:${span};--gembarq-span-md:${span};--gembarq-span-lg:${span};`;
  }
  if (isRecordValue(span)) {
    const sizes = ["sm", "md", "lg"] as const;
    if (!sizes.some((s) => typeof span[s] === "number")) return "";
    // A size left out says so: otherwise it takes the one of the box around it, by inheritance.
    return sizes.map((s) => `--gembarq-span-${s}:${typeof span[s] === "number" ? span[s] : "initial"};`).join("");
  }
  return "";
}

/** Safely converts any [`RuntimeValue`] to a display string. */
export function asText(val: RuntimeValue | undefined, fallback = ""): string {
  if (val === undefined || val === null) return fallback;
  return formatValue(val);
}

/** Safely converts a [`RuntimeValue`] to a boolean with fallback. */
export function asBool(val: RuntimeValue | undefined, fallback: boolean): boolean {
  return typeof val === "boolean" ? val : fallback;
}

/** Safely converts a [`RuntimeValue`] to a finite number with fallback. */
export function asNumber(val: RuntimeValue | undefined, fallback: number): number {
  return typeof val === "number" && Number.isFinite(val) ? val : fallback;
}

/**
 * Picks the on-screen keyboard for a `TextInput` pattern: the number pad when the pattern
 * accepts digits only (e.g. `[0-9]{8}`, `\\d+`), otherwise the default keyboard.
 */
export function inputModeForPattern(pattern: string): "numeric" | undefined {
  if (!pattern) return undefined;
  const stripped = pattern
    .replace(/^\^|\$$/g, "")
    .replace(/\{\d+(,\d*)?\}|[+*?]/g, "");
  return /^(?:\[0-9\]|\\d)+$/.test(stripped) ? "numeric" : undefined;
}

/** Set as a Svelte context for the widgets in a `Popup`, which has no "rest of the window". */
export const IN_POPUP = Symbol("gembarq-in-popup");
