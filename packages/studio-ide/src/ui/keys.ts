/**
 * Shell keyboard helpers (RFC-001 §8.1, A-32).
 *
 * Undo and redo are document-wide: Ctrl+Z / Ctrl+Y work from the canvas, the Event Sheet
 * and the Inspector, not only in the code editor. A field being typed in keeps the
 * browser's own undo for its text, and the code editor binds the same keys itself.
 */

/** Whether keys pressed in `target` belong to the text being typed there. */
export function isTextEntry(target: EventTarget | null): boolean {
  if (!target || typeof (target as Element).closest !== "function") return false;
  const el = target as HTMLElement;
  if (el.closest("[contenteditable=''], [contenteditable='true'], .cm-editor")) return true;
  if (el instanceof HTMLTextAreaElement) return !el.readOnly && !el.disabled;
  if (el instanceof HTMLInputElement) {
    const textual = ["text", "search", "url", "tel", "email", "password", "number", ""].includes(el.type);
    return textual && !el.readOnly && !el.disabled;
  }
  return false;
}

export type HistoryKey = "undo" | "redo";

/** Ctrl/Cmd+Z → undo; Ctrl/Cmd+Y and Ctrl/Cmd+Shift+Z → redo. */
export function historyKeyOf(e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "shiftKey" | "altKey">): HistoryKey | null {
  if (!(e.ctrlKey || e.metaKey) || e.altKey) return null;
  const k = e.key.toLowerCase();
  if (k === "z") return e.shiftKey ? "redo" : "undo";
  if (k === "y" && !e.shiftKey) return "redo";
  return null;
}
