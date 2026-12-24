/**
 * Right-click menus (A-67): what a menu holds, and which places keep the browser's own.
 * `ContextMenu.svelte` draws one; each pane fills it with things it can already do.
 */
import type { IconName } from "./icons.js";
import { isTextEntry } from "./keys.js";

/** A row of the menu. */
export interface MenuItem {
  readonly label: string;
  readonly icon: IconName;
  /** The keys that do the same, as shown (`Ctrl D`). */
  readonly keys?: string;
  readonly disabled?: boolean;
  /** Takes something away: shown in red, last. */
  readonly danger?: boolean;
  readonly run: () => void;
}

/** A row, a line between rows, or nothing (so that a list can leave rows out in place). */
export type MenuEntry = MenuItem | "line" | false | null | undefined;

/** A menu on screen. */
export interface OpenMenu {
  /** What it is for, in words: its first line, and its name for a screen reader. */
  readonly title: string;
  readonly entries: readonly MenuEntry[];
  readonly x: number;
  readonly y: number;
  /** What it was opened on: marked while the menu shows, and gets the focus back. */
  readonly on: HTMLElement | null;
}

/** The rows to draw: without the ones left out, and without lines that separate nothing. */
export function tidyEntries(entries: readonly MenuEntry[]): (MenuItem | "line")[] {
  const out: (MenuItem | "line")[] = [];
  for (const e of entries) {
    if (!e || (e === "line" && (out.length === 0 || out.at(-1) === "line"))) continue;
    out.push(e);
  }
  if (out.at(-1) === "line") out.pop();
  return out;
}

/** Whether a menu was asked for with the keyboard (Shift+F10 or the menu key). */
export function byKeyboard(e: MouseEvent): boolean {
  return e.button < 0 || (e.button !== 2 && !(e as PointerEvent).pointerType && !e.ctrlKey);
}

/** Whether the browser's own menu belongs here: in text being typed (paste, spelling) and on marked text (copy). */
export function keepsOwnMenu(e: MouseEvent): boolean {
  if (isTextEntry(e.target)) return true;
  const marked = typeof getSelection === "function" ? getSelection() : null;
  return !byKeyboard(e) && marked !== null && !marked.isCollapsed && e.target instanceof Node && marked.containsNode(e.target, true);
}

/**
 * Takes over a right-click: the menu to show, or `null` where the browser's own belongs. Asked for
 * with the keyboard, it opens at `on` instead of at the pointer. `drawn`: what is there is only a
 * picture of a screen, so its boxes are not for typing.
 */
export function openMenu(e: MouseEvent, title: string, entries: readonly MenuEntry[], on: HTMLElement | null = e.currentTarget as HTMLElement | null, drawn = false): OpenMenu | null {
  if (!drawn && keepsOwnMenu(e)) return null;
  e.preventDefault();
  e.stopPropagation();
  if (tidyEntries(entries).length === 0) return null;
  let { clientX: x, clientY: y } = e;
  if (byKeyboard(e) && on) {
    const r = on.getBoundingClientRect();
    x = r.left + Math.min(24, r.width / 2);
    y = r.top + Math.min(24, r.height / 2);
  }
  return { title, entries, x, y, on };
}
