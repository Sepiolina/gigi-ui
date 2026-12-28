/**
 * The looks an app can choose and the colours a widget can take (A-55), as Studio offers them.
 * Names and colours come from the compiler's catalog (`themes.json`). Pure: no DOM.
 */
import { texts, tr } from "../i18n/index.js";
import { BUILTIN_DESCRIPTORS, type ThemeDescriptor, type ThemeScheme, type ThemeStyle } from "@gembarq/ir-types";
import type { EditCommand, ViewModel } from "@gembarq/ir-types/edit";
import { BUILTIN_ENUMS } from "./catalog.js";

export const THEMES: readonly ThemeDescriptor[] = BUILTIN_DESCRIPTORS.themes;

/** What an app without `theme`, or with a name that does not exist, runs with. */
export const STANDARD_THEME = "industrial-dark";

export function themeOf(id: string | null | undefined): ThemeDescriptor {
  return THEMES.find((t) => t.id === id) ?? THEMES.find((t) => t.id === STANDARD_THEME)!;
}

/** Themes as the look picker groups them: by colour, then those with a style of their own (A-59). */
export const THEME_GROUPS: readonly { readonly label: string; readonly themes: readonly ThemeDescriptor[] }[] = (() => {
  const strong = (t: ThemeDescriptor): boolean => t.id.startsWith("contrast-");
  const plain = THEMES.filter((t) => t.style === "standard" && !strong(t));
  const styled = (...styles: ThemeStyle[]): ThemeDescriptor[] => THEMES.filter((t) => styles.includes(t.style));
  return [
    { get label() { return tr("Dark"); }, themes: plain.filter((t) => t.scheme === "dark") },
    { get label() { return tr("Light"); }, themes: plain.filter((t) => t.scheme === "light") },
    { get label() { return tr("Minimalist: no boxes, only what matters"); }, themes: styled("minimal") },
    { get label() { return tr("Signs: bold and plain, clear from far away"); }, themes: styled("sign") },
    { get label() { return tr("Retro: like the computers of the past"); }, themes: styled("retro", "terminal") },
    { get label() { return tr("Easiest to read"); }, themes: THEMES.filter(strong) },
  ];
})();

/** Writes the app's look, or removes the line for the standard one. */
export function setThemeCommand(app: NonNullable<ViewModel["app"]>, id: string): EditCommand {
  return { kind: "set_prop", node: app.node, prop: "theme", exprSrc: id === STANDARD_THEME ? null : JSON.stringify(id) };
}

export interface Swatch {
  /** `Tone.Teal`. */
  readonly src: string;
  readonly label: string;
  /** `#rrggbb`, as it looks in the app's theme. */
  readonly color: string;
}

const TONE_LABEL: Readonly<Record<string, string>> = texts("all", {
  Neutral: "Grey",
  Info: "Blue: for your information",
  Success: "Green: good",
  Warn: "Yellow: careful",
  Danger: "Red: wrong or dangerous",
  Teal: "Teal",
  Violet: "Violet",
  Pink: "Pink",
  Orange: "Orange",
});

/** The colours of a widget, as they look on a dark or light theme. */
export function toneSwatches(scheme: ThemeScheme): readonly Swatch[] {
  return BUILTIN_ENUMS["Tone"]!.map((t) => ({
    src: `Tone.${t}`,
    label: TONE_LABEL[t] ?? t,
    color: BUILTIN_DESCRIPTORS.tones[scheme][t.toLowerCase()]?.border ?? "#888888",
  }));
}

/** Widgets that show their `tone` (the renderer's `data-tone`). */
export const TONED_WIDGETS: ReadonlySet<string> = new Set(["StatusBanner", "Badge", "Button", "Panel", "LockPanel", "Popup", "Heading", "Text", "KeyValue", "ProgressBar"]);
