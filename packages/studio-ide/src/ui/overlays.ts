/**
 * How menus and dialogs behave (A-63), in one place so that all of them do the same.
 */

const FOCUSABLE = 'a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/** Whether an element can receive Tab focus (works in both Chromium and happy-dom). */
function isVisibleFocusable(el: HTMLElement): boolean {
  if (el.hasAttribute("hidden") || el.closest("[hidden], [inert]") !== null) return false;
  const style = getComputedStyle(el);
  return style.display !== "none" && style.visibility !== "hidden";
}

/** Whether the pointer really moved: a list that opens or scrolls under it sends a move of zero. */
export function pointerMoved(e: PointerEvent): boolean {
  return e.movementX !== 0 || e.movementY !== 0;
}

/**
 * Svelte action for a menu: the first row gets the focus, arrow keys and the pointer move it, so
 * only one row is ever marked. `onClose` is told whether the focus should go back to the button.
 */
export function menu(node: HTMLElement, options: { onClose: (refocus: boolean) => void }): { update(o: typeof options): void; destroy(): void } {
  let opts = options;
  const items = (): HTMLElement[] => [...node.querySelectorAll<HTMLElement>('[role^="menuitem"]:not(:disabled)')];
  const keys = (e: KeyboardEvent): void => {
    const list = items();
    const i = list.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: (i + 1) % list.length, ArrowUp: (i <= 0 ? list.length : i) - 1, Home: 0, End: list.length - 1 }[e.key];
    if (e.key === "Tab") opts.onClose(false);
    else if (e.key === "Escape" || to !== undefined) {
      e.preventDefault();
      e.stopPropagation();
      if (to === undefined) opts.onClose(true);
      else list[to]?.focus();
    }
  };
  const point = (e: PointerEvent): void => {
    if (!pointerMoved(e)) return;
    const row = (e.target as Element).closest<HTMLElement>('[role^="menuitem"]:not(:disabled)');
    if (row && row !== document.activeElement) row.focus({ preventScroll: true });
  };
  node.addEventListener("keydown", keys);
  node.addEventListener("pointermove", point);
  queueMicrotask(() => items()[0]?.focus({ preventScroll: true }));
  return {
    update(o) {
      opts = o;
    },
    destroy() {
      node.removeEventListener("keydown", keys);
      node.removeEventListener("pointermove", point);
    },
  };
}

/** Open dialogs, the one on top last. */
const open: HTMLElement[] = [];

/**
 * Svelte action for the box of a dialog. Tab stays inside it; Escape closes it wherever the focus
 * went; the focus goes back to where it was. Text can be marked past the edge of the box without
 * the release counting as a press outside. A key the dialog has handled itself is left alone.
 */
export function dialog(node: HTMLElement, options: { onClose: () => void }): { update(o: typeof options): void; destroy(): void } {
  let opts = options;
  const before = document.activeElement as HTMLElement | null;
  const backdrop = node.parentElement;
  open.push(node);
  queueMicrotask(() => {
    if (node.isConnected && !node.contains(document.activeElement)) node.focus({ preventScroll: true });
  });

  const keys = (e: KeyboardEvent): void => {
    if (e.defaultPrevented || open.at(-1) !== node) return;
    if (e.key === "Escape") {
      e.preventDefault();
      opts.onClose();
    } else if (e.key === "Tab") {
      const items = [...node.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(isVisibleFocusable);
      const i = items.indexOf(document.activeElement as HTMLElement);
      if (items.length > 0 && (e.shiftKey ? i <= 0 : i < 0 || i === items.length - 1)) {
        e.preventDefault();
        items[e.shiftKey ? items.length - 1 : 0]?.focus();
      }
    }
  };
  let inside = false;
  const press = (e: PointerEvent): void => {
    inside = node.contains(e.target as Node);
  };
  const click = (e: MouseEvent): void => {
    if (inside && e.target === backdrop) e.stopPropagation();
  };
  window.addEventListener("keydown", keys);
  document.addEventListener("pointerdown", press, true);
  backdrop?.addEventListener("click", click, true);
  return {
    update(o) {
      opts = o;
    },
    destroy() {
      open.splice(open.indexOf(node), 1);
      window.removeEventListener("keydown", keys);
      document.removeEventListener("pointerdown", press, true);
      backdrop?.removeEventListener("click", click, true);
      if (before?.isConnected && (document.activeElement === null || document.activeElement === document.body || node.contains(document.activeElement))) before.focus({ preventScroll: true });
    },
  };
}
