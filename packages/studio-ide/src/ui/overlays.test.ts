// Amendment A-63: menus, dialogs, tooltips and messages behave the same everywhere.
import { afterEach, describe, expect, it, vi } from "vitest";
import { stayMs } from "./messages.js";
import { dialog, menu } from "./overlays.js";
import { tipParts, tips } from "./tips.js";

const key = (el: EventTarget, k: string, shiftKey = false): KeyboardEvent => {
  const e = new KeyboardEvent("keydown", { key: k, shiftKey, bubbles: true, cancelable: true });
  el.dispatchEvent(e);
  return e;
};
const pointer = (el: Element, type: string, init: Partial<PointerEvent> = {}): void => {
  const e = new Event(type, { bubbles: true });
  Object.assign(e, { pointerType: "mouse", buttons: 0, movementX: 1, movementY: 0, ...init });
  el.dispatchEvent(e);
};
const html = (text: string): HTMLElement => {
  document.body.innerHTML = text;
  return document.body.firstElementChild as HTMLElement;
};

afterEach(() => {
  vi.useRealTimers();
  document.body.innerHTML = "";
});

describe("menu", () => {
  const rows = '<div role="menu"><button role="menuitem">a</button><button role="menuitem" disabled>b</button><button role="menuitemradio">c</button></div>';

  it("has one marked row, moved by the keys and by the pointer", async () => {
    const node = html(rows);
    const onClose = vi.fn();
    const m = menu(node, { onClose });
    await Promise.resolve();
    const [a, , c] = [...node.querySelectorAll("button")];
    expect(document.activeElement).toBe(a);
    key(a!, "ArrowDown");
    expect(document.activeElement).toBe(c);
    key(c!, "ArrowDown");
    expect(document.activeElement).toBe(a);
    pointer(c!, "pointermove");
    expect(document.activeElement).toBe(c);
    // The list opened under a pointer that stands still.
    pointer(a!, "pointermove", { movementX: 0 });
    expect(document.activeElement).toBe(c);
    m.destroy();
  });

  it("gives the focus back on Escape, and lets Tab go on", () => {
    const node = html(rows);
    const onClose = vi.fn();
    const m = menu(node, { onClose });
    expect(key(node.querySelector("button")!, "Escape").defaultPrevented).toBe(true);
    expect(onClose).toHaveBeenLastCalledWith(true);
    expect(key(node.querySelector("button")!, "Tab").defaultPrevented).toBe(false);
    expect(onClose).toHaveBeenLastCalledWith(false);
    m.destroy();
  });
});

describe("dialog", () => {
  it("closes on Escape wherever the focus is, the one on top first", () => {
    html('<div><button id="from">open</button><div><div id="one" tabindex="-1"></div></div><div><div id="two" tabindex="-1"></div></div></div>');
    document.getElementById("from")!.focus();
    const [one, two] = [vi.fn(), vi.fn()];
    const a = dialog(document.getElementById("one")!, { onClose: one });
    const b = dialog(document.getElementById("two")!, { onClose: two });
    key(document.body, "Escape");
    expect(one).not.toHaveBeenCalled();
    expect(two).toHaveBeenCalledOnce();
    b.destroy();
    key(document.body, "Escape");
    expect(one).toHaveBeenCalledOnce();
    a.destroy();
  });

  it("leaves a key alone that something inside has used", () => {
    const back = html('<div><div tabindex="-1"><input /></div></div>');
    const onClose = vi.fn();
    const d = dialog(back.firstElementChild as HTMLElement, { onClose });
    back.querySelector("input")!.addEventListener("keydown", (e) => e.preventDefault());
    key(back.querySelector("input")!, "Escape");
    expect(onClose).not.toHaveBeenCalled();
    d.destroy();
  });

  it("puts the focus back where it was", async () => {
    html('<div><button id="from">open</button><div><div id="box" tabindex="-1"><input /></div></div></div>');
    const from = document.getElementById("from")!;
    from.focus();
    const d = dialog(document.getElementById("box")!, { onClose: () => {} });
    await Promise.resolve();
    expect(document.activeElement).toBe(document.getElementById("box"));
    d.destroy();
    expect(document.activeElement).toBe(from);
  });

  it("does not count a press that began inside as a press outside", () => {
    const back = html('<div><div tabindex="-1"><input /></div></div>');
    const outside = vi.fn();
    back.addEventListener("click", outside);
    const d = dialog(back.firstElementChild as HTMLElement, { onClose: () => {} });
    pointer(back.querySelector("input")!, "pointerdown");
    back.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(outside).not.toHaveBeenCalled();
    pointer(back, "pointerdown");
    back.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(outside).toHaveBeenCalledOnce();
    d.destroy();
  });

  it("traps Tab and Shift+Tab inside the dialog in happy-dom", () => {
    const back = html('<div><div tabindex="-1"><button id="first">one</button><button hidden id="skip">hidden</button><button id="last">two</button></div></div>');
    const box = back.firstElementChild as HTMLElement;
    const first = back.querySelector<HTMLElement>("#first")!;
    const last = back.querySelector<HTMLElement>("#last")!;
    const d = dialog(box, { onClose: () => {} });
    last.focus();
    const fwd = key(last, "Tab");
    expect(fwd.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(first);
    const rev = key(first, "Tab", true);
    expect(rev.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(last);
    d.destroy();
  });
});

describe("tooltips", () => {
  it("splits the keys from the words", () => {
    expect(tipParts("Undo (Ctrl+Z)")).toEqual({ text: "Undo", keys: "Ctrl+Z" });
    expect(tipParts("Go to (F12)")).toEqual({ text: "Go to", keys: "F12" });
    expect(tipParts("Older square screen (5:4)")).toEqual({ text: "Older square screen (5:4)", keys: null });
  });

  it("shows the title in Studio's style, gives it back, and keeps the name of an icon button", () => {
    vi.useFakeTimers();
    const root = html('<div><button title="Save (Ctrl+S)"></button><button aria-expanded="true" title="More"></button></div>');
    const t = tips(root);
    const [save, more] = [...root.querySelectorAll("button")];
    const box = root.querySelector(".tip")!;
    pointer(save!, "pointerover");
    expect(save!.getAttribute("title")).toBe("");
    expect(save!.getAttribute("aria-label")).toBe("Save (Ctrl+S)");
    vi.advanceTimersByTime(600);
    expect(box.classList.contains("on")).toBe(true);
    expect(box.querySelector("kbd")!.textContent).toBe("Ctrl+S");
    // The panel of this one is open: a tip would lie over it.
    pointer(more!, "pointerover");
    vi.advanceTimersByTime(600);
    expect(box.classList.contains("on")).toBe(false);
    expect(save!.getAttribute("title")).toBe("Save (Ctrl+S)");
    expect(save!.hasAttribute("aria-label")).toBe(false);
    t.destroy();
    expect(more!.getAttribute("title")).toBe("More");
  });
});

it("a longer message stays longer, but not forever", () => {
  expect(stayMs("Saved")).toBeLessThan(stayMs("Saved to the folder of the app, with its pictures"));
  expect(stayMs("x".repeat(5000))).toBe(12_000);
});
