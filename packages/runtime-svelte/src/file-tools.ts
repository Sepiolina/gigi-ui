/** Small rules behind the file widgets (A-60). */

import { oldCodePage, type FileFilter, type FileHandle } from "@gembarq/host-bridge";

/** `1.2 MB`, for operators: whole kilobytes, one decimal above. */
export function sizeText(bytes: number): string {
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${Math.round(bytes / 1000)} KB`;
  if (bytes < 1_000_000_000) return `${(bytes / 1_000_000).toFixed(1)} MB`;
  return `${(bytes / 1_000_000_000).toFixed(1)} GB`;
}

/** A message as a sentence: `folder not found` → `Folder not found.` */
export function sentence(text: string): string {
  return `${text.slice(0, 1).toUpperCase()}${text.slice(1)}${/[.!?]$/.test(text) ? "" : "."}`;
}

const two = (n: number): string => String(n).padStart(2, "0");

/** `08:15` today, `Yesterday 08:15`, else `2026-12-01 08:15`, in the PC's own time. */
export function changedText(ms: number | undefined, now: number, yesterday = "Yesterday"): string {
  if (ms === undefined) return "";
  const d = new Date(ms);
  const time = `${two(d.getHours())}:${two(d.getMinutes())}`;
  const days = Math.round((startOfDay(now) - startOfDay(ms)) / 86_400_000);
  if (days === 0) return time;
  return `${days === 1 ? yesterday : `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`} ${time}`;
}

export function startOfDay(ms: number): number {
  const d = new Date(ms);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
}

/** Which files a `FileList` shows, by when they were changed. */
export type Period = "all" | "today" | "week";

/** Files whose name or folder has every word of `search`, changed in `period`. */
export function matchingFiles(files: readonly FileHandle[], search: string, period: Period, now: number): readonly FileHandle[] {
  const words = search.toLowerCase().split(/\s+/).filter((w) => w !== "");
  const from = period === "all" ? null : period === "today" ? startOfDay(now) : startOfDay(now) - 6 * 86_400_000;
  if (words.length === 0 && from === null) return files;
  return files.filter((f) => {
    const text = `${f.folder ?? ""}/${f.name}`.toLowerCase();
    return words.every((w) => text.includes(w)) && (from === null || (f.modified ?? 0) >= from);
  });
}

/** A dialog filter from `accept: [".csv", ".xlsx"]`. */
export function dialogFilters(accept: readonly string[]): FileFilter[] {
  const extensions = accept.map((a) => a.replace(/^\*?\./, "").trim()).filter((a) => a !== "" && a !== "*");
  return extensions.length === 0 ? [] : [{ name: extensions.map((e) => `.${e}`).join(", "), extensions }];
}

/** Reads `accept`, which an app gives as a list of texts. */
export function textList(v: unknown): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string" && x !== "") : [];
}

/** Where to start reading a piece of a long file, so no line is cut: after the next line break. */
export function afterFirstLine(text: string): string {
  const at = text.indexOf("\n");
  return at < 0 ? text : text.slice(at + 1);
}

/**
 * Text of a log. Windows programs also write UTF-16 (it starts with FF FE) and the old code pages,
 * which carry no mark: bytes that are not UTF-8 are read as `fallback`.
 */
export function decodeLog(bytes: Uint8Array, mark: Uint8Array = bytes, fallback = oldCodePage()): string {
  if (mark[0] === 0xff && mark[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (mark[0] === 0xfe && mark[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  // The first and last character may be cut in a piece of a long file.
  let from = 0;
  while (from < 3 && ((bytes[from] ?? 0) & 0xc0) === 0x80) from++;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(from), { stream: true });
  } catch {
    return new TextDecoder(fallback).decode(bytes);
  }
}
