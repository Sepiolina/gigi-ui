/**
 * Small per-user settings kept in `localStorage` (A-33): recent files and display density.
 * Every reader falls back to a default when storage is missing, full or holds junk.
 */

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
