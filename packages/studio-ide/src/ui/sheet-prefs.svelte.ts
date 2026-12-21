/** Event Sheet settings every picker shares and remembers (A-47). */
import { readJson, writeJson } from "./prefs.js";

const KEY = "gembarq.studio.sheet";

interface Saved {
  showCode?: unknown;
  hiddenHelp?: unknown;
}

const saved = (readJson(KEY) ?? {}) as Saved;

export const sheetPrefs = $state({
  /** Show the source next to the words. */
  showCode: saved.showCode === true,
  /** Help lines the author has hidden, by topic. */
  hiddenHelp: Array.isArray(saved.hiddenHelp) ? saved.hiddenHelp.filter((t): t is string => typeof t === "string") : [],
});

function save(): void {
  writeJson(KEY, $state.snapshot(sheetPrefs));
}

export function setShowCode(on: boolean): void {
  sheetPrefs.showCode = on;
  save();
}

export function setHelpHidden(topic: string, hidden: boolean): void {
  sheetPrefs.hiddenHelp = [...sheetPrefs.hiddenHelp.filter((t) => t !== topic), ...(hidden ? [topic] : [])];
  save();
}
