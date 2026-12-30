/**
 * Popups, locked values, banners and lists to choose from, drawn (A-81, A-82). Their rules are
 * tested in `runtime-core`.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/svelte";
import "@testing-library/jest-dom/vitest";
import { FakeHost } from "@gembarq/host-bridge";
import type { IrApp } from "@gembarq/ir-types";
import { GembarqRuntime } from "@gembarq/runtime-core";
import { afterEach, describe, expect, it, vi } from "vitest";
import GembarqApp from "./components/GembarqApp.svelte";
import AlertDialog from "./components/AlertDialog.svelte";
import SelectWidget from "./components/SelectWidget.svelte";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");
const golden = fs.readFileSync(path.join(root, "tests/fixtures/ir/batch_record.snap"), "utf8");
const example = (): IrApp => JSON.parse(golden.slice(golden.indexOf("\n{") + 1)) as IrApp;

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

function start(designMode = false, change: (ir: IrApp) => void = () => undefined) {
  const ir = example();
  change(ir);
  const host = new FakeHost();
  const runtime = new GembarqRuntime({ ir, host });
  runtime.start();
  const { container } = render(GembarqApp, { runtime, designMode });
  return { host, runtime, container, main: container.querySelector("main")! };
}

const field = (label: string) => screen.getByLabelText<HTMLInputElement>(label);
const type = (label: string, value: string) => fireEvent.input(field(label), { target: { value } });
const enter = (el: Element) => fireEvent.keyDown(el, { key: "Enter" });

it("lets the next scan take the place of the text that is there", async () => {
  start();
  await type("Serial No.", "sn-1");
  await enter(field("Serial No."));
  const el = field("Serial No.");
  expect([el.selectionStart, el.selectionEnd]).toEqual([0, 4]);
});

describe("a LockPanel", () => {
  it("moves the cursor on at once, greys the fields, and says what is missing", async () => {
    start();
    await waitFor(() => expect(field("Glue batch")).toHaveFocus());
    await fireEvent.click(screen.getByRole("button", { name: "Lock values" }));
    expect(screen.getByRole("alert")).toHaveTextContent("Fill in “Glue batch” first.");

    await type("Glue batch", "gl-7 ");
    // What is typed stays as it is while it means the same.
    expect(field("Glue batch").value).toBe("gl-7 ");
    await fireEvent.blur(field("Glue batch"));
    expect(field("Glue batch").value).toBe("GL-7");
    expect(screen.queryByRole("alert")).toBeNull();
    await enter(field("Glue batch"));
    expect(field("Opened on")).toHaveFocus();
    await type("Opened on", "31/12");
    await enter(field("Opened on"));
    const button = screen.getByRole("button", { name: "Lock values" });
    expect(button).toHaveFocus();

    await fireEvent.click(button);
    expect(field("Glue batch")).toBeDisabled();
    expect(field("Serial No.")).toHaveFocus();
    const change = screen.getByRole("button", { name: "Change" });
    expect(change).toBeEnabled();
    await fireEvent.click(change);
    expect(field("Glue batch")).toBeEnabled();
    expect(field("Glue batch")).toHaveFocus();
  });
});

describe("a banner", () => {
  it("shows what an event says, with its colour, instead of its own words", async () => {
    const { host, container } = start();
    const banner = container.querySelector<HTMLElement>(".gembarq-banner")!;
    expect(banner).toHaveTextContent("Scan a serial number");
    await type("Serial No.", "sn-1");
    await enter(field("Serial No."));
    expect(banner).toHaveTextContent("Checking SN-1…");
    host.resolveHttp(host.getPendingHttp()[0]!.spec.reqId, 200, { job: "", model: "", error_message: "Wrong station" });
    await waitFor(() => expect(banner).toHaveTextContent("SN-1 cannot be saved: Wrong station"));
    expect(banner).toHaveAttribute("data-tone", "danger");
    expect(banner.querySelector("[data-icon=cross]")).not.toBeNull();
  });
});

describe("a Popup", () => {
  it("stands in front of the screen, takes the cursor, and closes with × or Escape", async () => {
    const { runtime, main } = start();
    expect(screen.queryByRole("dialog")).toBeNull();
    const open = screen.getByRole("button", { name: "Note" });
    open.focus();
    await fireEvent.click(open);
    const popup = screen.getByRole("dialog", { name: "Note for this unit" });
    expect(main).toHaveAttribute("inert");
    expect(within(popup).getByLabelText("Note")).toHaveFocus();
    await fireEvent.click(within(popup).getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(main).not.toHaveAttribute("inert");
    await waitFor(() => expect(open).toHaveFocus());

    await fireEvent.click(open);
    await fireEvent.keyDown(screen.getByRole("dialog"), { key: "Escape" });
    expect(runtime.popups).toEqual([]);
  });

  it("has no × when the app closes it", async () => {
    const { runtime } = start(false, (ir) => {
      ir.stations[0]!.layout[1]!.props["closable"] = { op: "bool", value: false };
    });
    await fireEvent.click(screen.getByRole("button", { name: "Note" }));
    const popup = screen.getByRole("dialog");
    expect(within(popup).queryByRole("button", { name: "Close" })).toBeNull();
    await fireEvent.keyDown(popup, { key: "Escape" });
    expect(runtime.popups).toHaveLength(1);
    await fireEvent.click(within(popup).getByRole("button", { name: "Done" }));
    expect(runtime.popups).toEqual([]);
  });

  it("is a box below the screen while it is designed", () => {
    const { container } = start(true);
    expect(container.querySelector("main [data-widget-name=note_popup] [data-inline]")).toHaveTextContent("Note for this unit");
    expect(screen.queryByRole("dialog")).toBeNull();
  });
});

describe("a list to choose from", () => {
  const many = (ir: IrApp): void => {
    const text = JSON.stringify(ir).replace(/\{"op":"string","value":"Line 2"\}/, Array.from({ length: 9 }, (_, i) => `{"op":"string","value":"Cell ${i}"}`).join(","));
    Object.assign(ir, JSON.parse(text));
  };

  it("marks what is chosen now, and gives the pick to the app", async () => {
    const { runtime } = start();
    await fireEvent.click(screen.getByRole("button", { name: "Line" }));
    const popup = screen.getByRole("alertdialog");
    expect(within(popup).getByRole("button", { name: "Line 1" })).toHaveAttribute("aria-pressed", "true");
    expect(within(popup).queryByRole("textbox")).toBeNull();
    const pick = within(popup).getByRole("button", { name: "Line 3" });
    await waitFor(() => expect(pick).toBeEnabled());
    await fireEvent.click(pick);
    await waitFor(() => expect(runtime.getGlobal("line")).toBe("Line 3"));

    await fireEvent.click(screen.getByRole("button", { name: "Line" }));
    await fireEvent.keyDown(screen.getByRole("alertdialog"), { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
    expect(runtime.getGlobal("line")).toBe("Line 3");
  });

  it("looks for one in a long list, and Enter takes what is left", async () => {
    const { runtime } = start(false, many);
    await fireEvent.click(screen.getByRole("button", { name: "Line" }));
    const popup = screen.getByRole("alertdialog");
    await waitFor(() => expect(within(popup).getByRole("button", { name: "Cell 7" })).toBeEnabled());
    const find = within(popup).getByLabelText("Search");
    await fireEvent.input(find, { target: { value: "nothing" } });
    expect(popup).toHaveTextContent("No choice fits.");
    await fireEvent.input(find, { target: { value: "cell 7" } });
    expect(within(popup).queryByRole("button", { name: "Cell 6" })).toBeNull();
    await enter(find);
    await waitFor(() => expect(runtime.getGlobal("line")).toBe("Cell 7"));
  });
});

describe("accessibility and icon semantics", () => {
  it("labels a Popup by its heading element", async () => {
    start();
    await fireEvent.click(screen.getByRole("button", { name: "Note" }));
    const popup = screen.getByRole("dialog", { name: "Note for this unit" });
    const labelledBy = popup.getAttribute("aria-labelledby");
    expect(labelledBy).toBeTruthy();
    expect(document.getElementById(labelledBy!)?.tagName).toBe("H2");
    expect(document.getElementById(labelledBy!)).toHaveTextContent("Note for this unit");
  });

  it("renders a spinner and aria-busy on a busy Button without emoji", () => {
    const { container } = start(false, (ir) => {
      const findButton = (widgets: IrApp["stations"][number]["layout"]): IrApp["stations"][number]["layout"][number] | undefined => {
        for (const w of widgets) {
          if (w.kind === "Button") return w;
          const nested = findButton(w.children);
          if (nested) return nested;
        }
        return undefined;
      };
      const btn = findButton(ir.stations[0]!.layout);
      if (btn) btn.props["busy"] = { op: "bool", value: true };
    });
    const busyBtn = container.querySelector<HTMLButtonElement>("button.gembarq-btn[aria-busy='true']")!;
    expect(busyBtn).not.toBeNull();
    expect(busyBtn.querySelector(".gembarq-btn-spinner")).not.toBeNull();
    expect(busyBtn.textContent).not.toContain("⏳");
  });

  it("renders an SVG icon in AlertDialog and links wrong-code feedback to the input", () => {
    const { container } = render(AlertDialog, {
      alert: {
        id: 1,
        kind: "unlock",
        tone: "danger",
        title: "Station locked",
        message: "Ask a line lead to unlock this station.",
        labels: ["Unlock"],
        buttons: ["Unlock"],
        holdMs: 0,
        holding: false,
        note: "wrong_code",
        nudges: 0,
        current: null,
      },
      waiting: 0,
      say: (text: string) => text,
      onPress: () => undefined,
      onDismiss: () => undefined,
      onHold: () => undefined,
      onCode: () => false,
    });
    expect(container.querySelector(".gembarq-alert-icon svg[data-icon='alert']")).not.toBeNull();
    const input = container.querySelector<HTMLInputElement>("#gembarq-alert-code")!;
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAttribute("aria-describedby", "gembarq-alert-note");
    expect(container.querySelector("#gembarq-alert-note")).toHaveTextContent("That code does not open this alert. Scan or type a valid code.");
  });

  it("renders SelectWidget as an accessible listbox with full keyboard parity and no native select", async () => {
    let chosen = "a";
    const { container } = render(SelectWidget, {
      id: 42,
      ariaLabel: "Line",
      options: [
        { value: "a", label: "Alpha" },
        { value: "b", label: "Beta" },
        { value: "c", label: "Gamma" },
      ],
      value: chosen,
      disabled: false,
      flow: null,
      hasHint: false,
      onSelect: (next: string) => (chosen = next),
      onConfirm: () => undefined,
      onBack: () => undefined,
    });
    expect(container.querySelector("select")).toBeNull();
    expect(container.querySelector(".gembarq-select-chevron-svg")).not.toBeNull();
    expect(container.querySelector("svg[data-icon='down']")).toBeNull();
    const trigger = screen.getByRole("combobox", { name: "Line" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(trigger).toHaveTextContent("Alpha");

    // ArrowDown opens, End jumps to Gamma, Enter selects Gamma.
    await fireEvent.keyDown(trigger, { key: "ArrowDown" });
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getAllByRole("option")).toHaveLength(3);
    await fireEvent.keyDown(trigger, { key: "End" });
    await fireEvent.keyDown(trigger, { key: "Enter" });
    expect(chosen).toBe("c");
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    // Selecting with a mouse happens on click (release), not on mousedown.
    await fireEvent.click(trigger);
    const beta = screen.getByRole("option", { name: "Beta" });
    await fireEvent.mouseDown(beta);
    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(chosen).toBe("c");
    await fireEvent.click(beta);
    expect(chosen).toBe("b");
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    // Escape closes without changing selection.
    await fireEvent.click(trigger);
    await fireEvent.keyDown(trigger, { key: "ArrowUp" });
    await fireEvent.keyDown(trigger, { key: "Escape" });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(chosen).toBe("b");

    // Typeahead while closed picks Gamma.
    await fireEvent.keyDown(trigger, { key: "g" });
    expect(chosen).toBe("c");
  });

  it("sets data-motion on SelectWidget only when motion is configured to a non-default speed", () => {
    const base = {
      options: [{ value: "a", label: "Alpha" }],
      value: "a",
      disabled: false,
      flow: null,
      hasHint: false,
      onSelect: () => undefined,
      onConfirm: () => undefined,
      onBack: () => undefined,
    };
    const rDefault = render(SelectWidget, { id: 101, ...base });
    expect(rDefault.container.querySelector(".gembarq-select")).not.toHaveAttribute("data-motion");
    const rNormal = render(SelectWidget, { id: 102, motion: "normal", ...base });
    expect(rNormal.container.querySelector(".gembarq-select")).not.toHaveAttribute("data-motion");
    const rSlow = render(SelectWidget, { id: 103, motion: "slow", ...base });
    expect(rSlow.container.querySelector(".gembarq-select")).toHaveAttribute("data-motion", "slow");
    const rNone = render(SelectWidget, { id: 104, motion: "none", ...base });
    expect(rNone.container.querySelector(".gembarq-select")).toHaveAttribute("data-motion", "none");
  });

  it("shows and hides a button dynamically via show/hide/toggle actions", async () => {
    const { runtime, container } = start(false, (ir) => {
      const findBtn = (list: IrApp["stations"][number]["layout"], name: string): IrApp["stations"][number]["layout"][number] | undefined => {
        for (const w of list) {
          if (w.name === name) return w;
          const nested = findBtn(w.children, name);
          if (nested) return nested;
        }
        return undefined;
      };
      const note = findBtn(ir.stations[0]!.layout, "add_note");
      if (note) note.props["visible"] = { op: "bool", value: false };
    });
    const noteWrap = () => container.querySelector('[data-widget-name="add_note"]');
    expect(noteWrap()).toBeNull();

    const parts = (runtime as unknown as { stationScope: { parts: { call: (id: number, action: string, text: string, depth: number) => void } } }).stationScope.parts;
    const noteDef = runtime.getCurrentStationDef()!.layout;
    const findId = (list: typeof noteDef, name: string): number => {
      for (const w of list) {
        if (w.name === name) return w.id;
        const found = findId(w.children, name);
        if (found >= 0) return found;
      }
      return -1;
    };
    const noteId = findId(noteDef, "add_note");
    expect(noteId).toBeGreaterThanOrEqual(0);
    parts.call(noteId, "show", "", 0);
    await waitFor(() => expect(noteWrap()).not.toBeNull());

    parts.call(noteId, "toggle", "", 0);
    await waitFor(() => expect(noteWrap()).toBeNull());

    parts.call(noteId, "toggle", "", 0);
    await waitFor(() => expect(noteWrap()).not.toBeNull());

    parts.call(noteId, "hide", "", 0);
    await waitFor(() => expect(noteWrap()).toBeNull());
  });
});
