import { fireEvent, render, screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import { DocumentStore } from "../document/store.js";
import { LocalEngineClient } from "../engine/client.js";
import { buildOutline, indexView, type OutlineItem } from "../model/outline.js";
import { loadWasm, readRepoFile, wasmAvailable } from "../test-utils.js";
import ContextMenu from "./ContextMenu.svelte";
import { openMenu, tidyEntries, type MenuItem, type OpenMenu } from "./context-menu.js";
import { outlineMenu, type OutlineActions } from "./outline-menu.js";

const item = (label: string, more: Partial<MenuItem> = {}): MenuItem => ({ label, icon: "copy", run: () => {}, ...more });

/** Right-clicks `el` with a menu of one row and says what came of it. */
function rightClick(el: HTMLElement): { menu: OpenMenu | null; prevented: boolean } {
  let menu: OpenMenu | null = null;
  el.addEventListener("contextmenu", (e) => (menu = openMenu(e, "Thing", [item("Do it")])), { once: true });
  const e = new MouseEvent("contextmenu", { button: 2, clientX: 40, clientY: 50, bubbles: true, cancelable: true });
  el.dispatchEvent(e);
  return { menu, prevented: e.defaultPrevented };
}

describe("right-click menus (A-67)", () => {
  it("leave out rows that do not apply, and lines that separate nothing", () => {
    const a = item("A");
    const b = item("B");
    expect(tidyEntries(["line", a, null, "line", false, "line", b, undefined, "line"])).toEqual([a, "line", b]);
    expect(tidyEntries([null, "line"])).toEqual([]);
  });

  it("take over on a thing, but leave text boxes their own menu", () => {
    document.body.innerHTML = '<div id="row">row</div><input id="box" />';
    const row = rightClick(document.getElementById("row")!);
    expect(row.prevented).toBe(true);
    expect(row.menu).toMatchObject({ title: "Thing", x: 40, y: 50 });
    const box = rightClick(document.getElementById("box")!);
    expect(box).toEqual({ menu: null, prevented: false });
  });

  it("close first, give the focus back, and then do what was chosen", async () => {
    document.body.innerHTML = '<button id="from">x</button>';
    const on = document.getElementById("from")!;
    const order: string[] = [];
    const run = vi.fn(() => order.push(document.activeElement === on ? "ran with focus back" : "ran"));
    const { rerender } = render(ContextMenu, { props: { menu: { title: "Thing", x: 1, y: 1, on, entries: [item("Copy", { run, keys: "Ctrl D" }), item("Move", { disabled: true })] }, onClose: () => order.push("closed") } });
    expect(on.hasAttribute("data-menu-open")).toBe(true);
    expect((screen.getByRole("menuitem", { name: "Move" }) as HTMLButtonElement).disabled).toBe(true);
    await fireEvent.click(screen.getByRole("menuitem", { name: /^Copy/ }));
    expect(order).toEqual(["closed", "ran with focus back"]);
    order.length = 0;
    await fireEvent.pointerDown(screen.getByRole("menu"));
    expect(order).toEqual([]);
    await fireEvent.pointerDown(document.body);
    expect(order).toEqual(["closed"]);
    void rerender;
  });
});

describe.runIf(wasmAvailable)("the outline's menu (A-67)", () => {
  it("has rows for every kind of thing, and only looks when the text cannot be read", async () => {
    const store = await DocumentStore.open(new LocalEngineClient(await loadWasm()), "file:///m.gembarq", readRepoFile("examples/mes_station_rest.gembarq"));
    const view = store.snapshot.view;
    const index = indexView(view);
    const calls: string[] = [];
    const log = (name: string) => (...args: unknown[]) => void calls.push(`${name} ${args.filter((x) => typeof x !== "object").join(" ")}`.trim());
    const act = (readOnly: boolean): OutlineActions => ({
      readOnly, showScreen: log("screen"), showEvent: log("event"), openPieceEvent: log("piece"), translate: log("translate"), copyPiece: log("copy"), add: log("add"),
      addScreen: log("addScreen"), connect: log("connect"), rename: log("rename"), move: log("move"), showCode: log("code"), remove: log("remove"),
    });
    const all: OutlineItem[] = [];
    const walk = (list: readonly OutlineItem[]): void => list.forEach((o) => (all.push(o), walk(o.children)));
    walk(buildOutline(view));
    const rows = (o: OutlineItem, readOnly = false): MenuItem[] => tidyEntries(outlineMenu(o, o.path ? index.get(o.path) : undefined, view, act(readOnly))).filter((x) => x !== "line");

    const kinds = new Map(all.filter((o) => o.path).map((o) => [o.kind, rows(o).map((r) => r.label)]));
    expect(kinds.get("station")).toEqual(["Show the screen", "Add a value…", "Add a device or timer…", "Rename…", "Show in the code", "Delete screen"]);
    expect(kinds.get("event")).toEqual(["Open in the Event Sheet", "Move up", "Move down", "Show in the code", "Delete event"]);
    expect(kinds.get("api")).toEqual(["Add a request…", "Change server…", "Rename…", "Show in the code", "Delete"]);
    expect(kinds.get("request")).toEqual(["Change request…", "Rename…", "Show in the code", "Delete"]);
    expect(kinds.get("app")).toEqual(["Languages…", "Show in the code"]);
    for (const o of all.filter((x) => x.path)) {
      expect(rows(o).some((r) => r.label === "Show in the code"), o.label).toBe(true);
      // Without a readable text nothing can be changed; looking still works.
      for (const r of rows(o, true)) if (!/^(Show|Open)|…$/.test(r.label)) expect(r.disabled, `${o.label}: ${r.label}`).toBe(true);
    }

    const button = all.find((o) => o.label === "Button #sign_in")!;
    expect(rows(button)[0]!.label).toBe("When pressed…");
    rows(button).find((r) => r.label === "Make a copy")!.run();
    rows(button).at(-1)!.run();
    expect(calls).toEqual(["copy Login", "remove the button"]);
    await store.close();
  });
});
