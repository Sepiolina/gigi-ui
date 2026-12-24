/**
 * Studio's own tooltips (A-63). The browser's come late, look foreign and lie over a panel that
 * the press just opened. This one shows every `title` in the same style, also when a button gets
 * the focus from the keyboard, and goes away with the first press or key.
 */
const WAIT_MS = 500;
/** Going from one button to the next, the second tip comes at once. */
const NEXT_MS = 300;

/** Splits "Undo (Ctrl+Z)" into its words and its keys. */
export function tipParts(title: string): { text: string; keys: string | null } {
  const m = /^(.*\S)\s*\(((?:Ctrl|Alt|Shift|F\d)[^()]*)\)$/s.exec(title);
  return m ? { text: m[1]!, keys: m[2]! } : { text: title, keys: null };
}

/** Svelte action for the root of Studio. The app that runs inside it keeps the browser's own. */
export function tips(root: HTMLElement): { destroy(): void } {
  let el: HTMLElement | null = null;
  /** The browser would show its own: the title is put aside while the pointer is on the element. */
  let title = "";
  let named = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let hiddenAt = -Infinity;
  const box = document.createElement("div");
  box.className = "tip";
  box.setAttribute("popover", "manual");
  // The element says the same to a screen reader; this is only its picture.
  box.setAttribute("aria-hidden", "true");
  root.append(box);

  const shown = (): boolean => box.classList.contains("on");

  function hide(): void {
    if (timer) clearTimeout(timer);
    timer = null;
    if (!shown()) return;
    hiddenAt = performance.now();
    box.classList.remove("on");
    box.hidePopover?.();
  }

  function leave(): void {
    hide();
    if (el) {
      if (!el.getAttribute("title")) el.setAttribute("title", title);
      if (named) el.removeAttribute("aria-label");
    }
    el = null;
  }

  function show(): void {
    if (!el?.isConnected || el.getAttribute("aria-expanded") === "true") return;
    // The title may have changed while the pointer rested here.
    title = el.getAttribute("title") || title;
    el.setAttribute("title", "");
    const { text, keys } = tipParts(title);
    box.textContent = text;
    if (keys) {
      const k = document.createElement("kbd");
      k.textContent = keys;
      box.append(" ", k);
    }
    box.classList.add("on");
    // Shown again, it is on top of whatever opened since.
    box.showPopover?.();
    const a = el.getBoundingClientRect();
    const b = box.getBoundingClientRect();
    const below = a.bottom + 7 + b.height < window.innerHeight - 6;
    box.style.left = `${Math.max(6, Math.min(a.left + a.width / 2 - b.width / 2, window.innerWidth - b.width - 6))}px`;
    box.style.top = `${below ? a.bottom + 7 : Math.max(6, a.top - 7 - b.height)}px`;
  }

  function enter(next: HTMLElement | null, wait: number): void {
    if (next === el) return;
    leave();
    const t = next?.getAttribute("title");
    if (!next || !t || next.closest(".gembarq-root, iframe")) return;
    el = next;
    title = t;
    named = !el.hasAttribute("aria-label") && !el.hasAttribute("aria-labelledby") && el.textContent?.trim() === "";
    if (named) el.setAttribute("aria-label", t);
    el.setAttribute("title", "");
    timer = setTimeout(show, wait);
  }

  const titled = (e: Event): HTMLElement | null => {
    const t = e.target as Element | null;
    // The one the pointer is on has its title put aside.
    if (el && t && el.contains(t)) return t.closest<HTMLElement>("[title]:not([title=''])") ?? el;
    return t?.closest?.<HTMLElement>("[title]") ?? null;
  };
  const over = (e: PointerEvent): void => {
    if (e.pointerType === "touch" || e.buttons !== 0) return;
    enter(titled(e), performance.now() - hiddenAt < NEXT_MS ? 60 : WAIT_MS);
  };
  const out = (e: PointerEvent): void => {
    if (!e.relatedTarget) leave();
  };
  const focus = (e: FocusEvent): void => {
    if ((e.target as Element).matches?.(":focus-visible:not(input, textarea, select, [role^='menuitem'], [role='option'])")) enter(titled(e), WAIT_MS);
  };
  const opts = { capture: true, passive: true };
  root.addEventListener("pointerover", over, opts);
  root.addEventListener("pointerout", out, opts);
  root.addEventListener("focusin", focus, opts);
  root.addEventListener("focusout", leave, opts);
  root.addEventListener("pointerdown", hide, opts);
  root.addEventListener("wheel", hide, opts);
  window.addEventListener("keydown", hide, opts);
  return {
    destroy() {
      leave();
      box.remove();
      root.removeEventListener("pointerover", over, opts);
      root.removeEventListener("pointerout", out, opts);
      root.removeEventListener("focusin", focus, opts);
      root.removeEventListener("focusout", leave, opts);
      root.removeEventListener("pointerdown", hide, opts);
      root.removeEventListener("wheel", hide, opts);
      window.removeEventListener("keydown", hide, opts);
    },
  };
}
