/**
 * Studio colour theme: light, dark, or follow the OS. Saved per user in `localStorage`; the
 * shell sets `data-theme` on `<html>` so every pane (and the CodeMirror view) picks up the same
 * tokens from `studio.css`. The preview frame and the canvas keep the app's own theme.
 */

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

/** Cycles light → dark → system, the order of the toggle's tooltip. */
export function nextTheme(pref: ThemePref): ThemePref {
  return pref === "light" ? "dark" : pref === "dark" ? "system" : "light";
}
