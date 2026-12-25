/**
 * Studio's own look: light, dark, or follow the OS, and an accent colour (A-55). Saved per user in `localStorage`; the
 * shell sets `data-theme` on `<html>` so every pane (and the CodeMirror view) picks up the same
 * tokens from `studio.css`. The preview frame and the canvas keep the app's own theme.
 */
import { texts } from "../i18n/index.js";

export type ThemePref = "system" | "light" | "dark";
export type Theme = "light" | "dark";

export const THEME_KEY = "gembarq.studio.theme";

export function parseTheme(raw: string | null | undefined): ThemePref {
  return raw === "light" || raw === "dark" || raw === "system" ? raw : "system";
}

export function loadTheme(storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): ThemePref {
  try {
    return parseTheme(storage?.getItem(THEME_KEY));
  } catch {
    return "system";
  }
}

export function saveTheme(pref: ThemePref, storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage): void {
  try {
    storage?.setItem(THEME_KEY, pref);
  } catch {
    // Not remembered in private mode; the choice still applies to this window.
  }
}

/** The OS preference, dark when unknown (Studio's original look). */
export function systemTheme(): Theme {
  const mq = typeof globalThis.matchMedia === "function" ? globalThis.matchMedia("(prefers-color-scheme: light)") : null;
  return mq?.matches ? "light" : "dark";
}

export function resolveTheme(pref: ThemePref, system: Theme = systemTheme()): Theme {
  return pref === "system" ? system : pref;
}

/** Studio's own colour (A-55): it marks what is picked and the main button of each area. */
export const ACCENTS = texts(["label"], [
  { id: "blue", label: "Blue", color: "#2f6be6" },
  { id: "violet", label: "Violet", color: "#7c4dea" },
  { id: "teal", label: "Teal", color: "#0f8a80" },
  { id: "green", label: "Green", color: "#1c8f4a" },
  { id: "orange", label: "Orange", color: "#cf4d12" },
  { id: "pink", label: "Pink", color: "#cc2670" },
  { id: "graphite", label: "Graphite", color: "#55647a" },
] as const);
export type Accent = (typeof ACCENTS)[number]["id"];

export const ACCENT_KEY = "gembarq.studio.accent";

export function parseAccent(raw: string | null | undefined): Accent {
  return ACCENTS.find((a) => a.id === raw)?.id ?? "blue";
}

export function loadAccent(storage: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): Accent {
  try {
    return parseAccent(storage?.getItem(ACCENT_KEY));
  } catch {
    return "blue";
  }
}

export function saveAccent(accent: Accent, storage: Pick<Storage, "setItem"> | undefined = globalThis.localStorage): void {
  try {
    storage?.setItem(ACCENT_KEY, accent);
  } catch {
    // Not remembered in private mode; the choice still applies to this window.
  }
}
