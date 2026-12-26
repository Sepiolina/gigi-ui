/**
 * Small per-user settings kept in `localStorage` (A-33): recent files and display density.
 * Every reader falls back to a default when storage is missing, full or holds junk.
 */

import type { DiagramStyle } from "@gembarq/ir-types/edit";
import { isLoopbackUrl } from "../host.js";
import { readLogSetup, type LogSetup } from "../model/log-setup.js";
import { DEFAULT_HELPER, HELPER_KEY, type HelperSettings } from "../model/helper.js";

type Read = Pick<Storage, "getItem"> | undefined;
type Write = Pick<Storage, "setItem"> | undefined;

function store(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

export function readJson(key: string, storage: Read = store()): unknown {
  try {
    const raw = storage?.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : undefined;
  } catch {
    return undefined;
  }
}

export function writeJson(key: string, value: unknown, storage: Write = store()): void {
  try {
    storage?.setItem(key, JSON.stringify(value));
  } catch {
    // Private mode or full storage: the setting lasts for this window only.
  }
}

// --- Recent files ---------------------------------------------------------------------------

export const RECENT_KEY = "gembarq.studio.recent";
export const RECENT_MAX = 8;

export interface RecentFile {
  readonly path: string;
  readonly name: string;
  /** When it was last opened (ms since epoch). */
  readonly at: number;
}

export function loadRecent(storage: Read = store()): RecentFile[] {
  const raw = readJson(RECENT_KEY, storage);
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (r): r is RecentFile =>
        typeof r === "object" && r !== null && typeof r.path === "string" && r.path !== "" && typeof r.name === "string" && typeof r.at === "number",
    )
    .slice(0, RECENT_MAX);
}

/** `file` moved to the top (newest first); files without a path (not saved yet) are left out. */
export function withRecent(list: readonly RecentFile[], file: { path: string; name: string }, at = Date.now()): RecentFile[] {
  if (file.path === "") return [...list];
  return [{ path: file.path, name: file.name, at }, ...list.filter((r) => r.path !== file.path)].slice(0, RECENT_MAX);
}

export function withoutRecent(list: readonly RecentFile[], path: string): RecentFile[] {
  return list.filter((r) => r.path !== path);
}

export function saveRecent(list: readonly RecentFile[], storage: Write = store()): void {
  writeJson(RECENT_KEY, list, storage);
}

/** `/home/me/lines/line7/line7.gembarq` → `…/lines/line7`, for the second line of a recent entry. */
export function shortFolder(path: string): string {
  const parts = path.split(/[\\/]/).filter(Boolean);
  parts.pop();
  if (parts.length === 0) return "";
  return parts.length <= 2 ? parts.join("/") : `…/${parts.slice(-2).join("/")}`;
}

// --- Strict checks (A-36) -------------------------------------------------------------------

export const STRICT_KEY = "gembarq.studio.strict";

/** Whether the strict checks (`W50xx`) count as errors. Off by default. */
export function loadStrict(storage: Read = store()): boolean {
  try {
    return storage?.getItem(STRICT_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveStrict(on: boolean, storage: Write = store()): void {
  try {
    storage?.setItem(STRICT_KEY, on ? "1" : "0");
  } catch {
    // Applies to this window only.
  }
}

// --- Helper (A-36) -------------------------------------------------------------------------

/** Where the helper's model server is. Junk or a non-local address falls back to the default. */
export function loadHelper(storage: Read = store()): HelperSettings {
  const v = readJson(HELPER_KEY, storage) as Partial<HelperSettings> | undefined;
  if (!v || typeof v.url !== "string" || typeof v.model !== "string" || !isLoopbackUrl(v.url) || !v.model.trim()) {
    return DEFAULT_HELPER;
  }
  return { url: v.url, model: v.model };
}

export const HELPER_ON_KEY = "gembarq.studio.helperOn";

/** Whether Studio offers the AI helper at all (A-51). Off until the author turns it on in About. */
export function loadHelperOn(storage: Read = store()): boolean {
  try {
    return storage?.getItem(HELPER_ON_KEY) === "1";
  } catch {
    return false;
  }
}

export function saveHelperOn(on: boolean, storage: Write = store()): void {
  try {
    storage?.setItem(HELPER_ON_KEY, on ? "1" : "0");
  } catch {
    // Applies to this window only.
  }
}

export function saveHelper(settings: HelperSettings, storage: Write = store()): void {
  writeJson(HELPER_KEY, settings, storage);
}

// --- Diagram style (A-37) -------------------------------------------------------------------

export const DIAGRAM_STYLE_KEY = "gembarq.studio.diagramStyle";

/** `modern` unless the author picked `official`. */
export function loadDiagramStyle(storage: Read = store()): DiagramStyle {
  try {
    return storage?.getItem(DIAGRAM_STYLE_KEY) === "official" ? "official" : "modern";
  } catch {
    return "modern";
  }
}

export function saveDiagramStyle(style: DiagramStyle, storage: Write = store()): void {
  try {
    storage?.setItem(DIAGRAM_STYLE_KEY, style);
  } catch {
    // Applies to this window only.
  }
}

// --- Log files on the client PC (A-75) ------------------------------------------------------

export const LOG_SETUP_KEY = "gembarq.studio.logSetup";

/** What was chosen last, so the same lines can be copied for the next PC. */
export function loadLogSetup(storage: Read = store()): LogSetup {
  return readLogSetup(readJson(LOG_SETUP_KEY, storage));
}

export function saveLogSetup(setup: LogSetup, storage: Write = store()): void {
  writeJson(LOG_SETUP_KEY, setup, storage);
}

// --- Updates of Studio (A-77) ---------------------------------------------------------------

export const UPDATES_KEY = "gembarq.studio.updates";

export interface UpdatePrefs {
  /** Look for a newer Studio by itself. On until the author turns it off. */
  readonly auto: boolean;
  /** The version whose message was put away. */
  readonly seen: string;
  /** Set just before an update: the version that was running, the one to come, and the open app. */
  readonly pending: { readonly from: string; readonly to: string; readonly file: string } | null;
}

export function loadUpdatePrefs(storage: Read = store()): UpdatePrefs {
  const v = (readJson(UPDATES_KEY, storage) ?? {}) as { auto?: unknown; seen?: unknown; pending?: Record<string, unknown> | null };
  const text = (x: unknown): string => (typeof x === "string" ? x : "");
  const p = v.pending;
  return {
    auto: v.auto !== false,
    seen: text(v.seen),
    pending: p && text(p["to"]) ? { from: text(p["from"]), to: text(p["to"]), file: text(p["file"]) } : null,
  };
}

export function saveUpdatePrefs(part: Partial<UpdatePrefs>, storage: (Read & Write) | undefined = store()): void {
  writeJson(UPDATES_KEY, { ...loadUpdatePrefs(storage), ...part }, storage);
}

// --- Density --------------------------------------------------------------------------------

export type Density = "comfortable" | "compact";
export const DENSITY_KEY = "gembarq.studio.density";

export function loadDensity(storage: Read = store()): Density {
  try {
    return storage?.getItem(DENSITY_KEY) === "compact" ? "compact" : "comfortable";
  } catch {
    return "comfortable";
  }
}

export function saveDensity(d: Density, storage: Write = store()): void {
  try {
    storage?.setItem(DENSITY_KEY, d);
  } catch {
    // Applies to this window only.
  }
}
