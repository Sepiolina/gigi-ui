/**
 * Crash recovery (A-33): while a document has unsaved changes, its text is kept in
 * `localStorage` (debounced). Saving or discarding removes the draft. When the same file is
 * opened again with a draft that differs from the disk text, Studio offers to restore it.
 */
import { dateLocale, tr } from "../i18n/index.js";
import { readJson, writeJson } from "./prefs.js";

export const DRAFT_PREFIX = "gembarq.studio.draft:";
export const DRAFT_MAX = 10;

export interface Draft {
  /** File path, or empty for a document that was never saved. */
  readonly path: string;
  readonly name: string;
  readonly text: string;
  /** The text on disk the draft was edited from (to tell a stale draft from a fresh one). */
  readonly baseText: string;
  /** The text of `<app>.mocks.json`, when that has unsaved changes too (A-73). */
  readonly servers?: string | undefined;
  /** When it was kept (ms since epoch). */
  readonly at: number;
}

/** Storage key for a document: its path, or `untitled:<name>`. */
export function draftKey(doc: { path: string; name: string }): string {
  return DRAFT_PREFIX + (doc.path === "" ? `untitled:${doc.name}` : doc.path);
}

function storage(): Storage | undefined {
  try {
    return globalThis.localStorage;
  } catch {
    return undefined;
  }
}

function isDraft(v: unknown): v is Draft {
  if (typeof v !== "object" || v === null) return false;
  const d = v as Record<string, unknown>;
  return typeof d["path"] === "string" && typeof d["name"] === "string" && typeof d["text"] === "string" && typeof d["baseText"] === "string" && typeof d["at"] === "number";
}

export function loadDraft(doc: { path: string; name: string }, s: Storage | undefined = storage()): Draft | null {
  const v = readJson(draftKey(doc), s);
  return isDraft(v) ? v : null;
}

/** Every kept draft, newest first. */
export function listDrafts(s: Storage | undefined = storage()): Draft[] {
  if (!s) return [];
  const out: Draft[] = [];
  try {
    for (let i = 0; i < s.length; i++) {
      const k = s.key(i);
      if (!k?.startsWith(DRAFT_PREFIX)) continue;
      const v = readJson(k, s);
      if (isDraft(v)) out.push(v);
    }
  } catch {
    return [];
  }
  return out.sort((a, b) => b.at - a.at);
}

export function saveDraft(d: Draft, s: Storage | undefined = storage()): void {
  writeJson(draftKey(d), d, s);
  // Keep the newest few; old drafts of other files are dropped first.
  const all = listDrafts(s);
  for (const old of all.slice(DRAFT_MAX)) clearDraft(old, s);
}

export function clearDraft(doc: { path: string; name: string }, s: Storage | undefined = storage()): void {
  try {
    s?.removeItem(draftKey(doc));
  } catch {
    // Nothing to do.
  }
}

/** A draft worth offering for this file: it differs from what is on disk now, or has servers that were not saved. */
export function draftToOffer(doc: { path: string; name: string; text: string }, s: Storage | undefined = storage()): Draft | null {
  const d = loadDraft(doc, s);
  return d && (d.text !== doc.text || d.servers !== undefined) ? d : null;
}

/** "5 minutes ago", "yesterday at 14:05". */
export function whenLabel(at: number, now = Date.now()): string {
  const min = Math.round((now - at) / 60000);
  if (min < 1) return tr("just now");
  if (min < 60) return min === 1 ? tr("1 minute ago") : tr("{1} minutes ago", min);
  const h = Math.round(min / 60);
  if (h < 24) return h === 1 ? tr("1 hour ago") : tr("{1} hours ago", h);
  return new Date(at).toLocaleString(dateLocale());
}
