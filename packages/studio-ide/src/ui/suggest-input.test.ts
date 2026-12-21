import { fireEvent, render, screen } from "@testing-library/svelte";
import { describe, expect, it, vi } from "vitest";
import type { Suggestion } from "../model/complete.js";
import SuggestInput from "./SuggestInput.svelte";

const item = (label: string, insert = label): Suggestion => ({ label, insert, kind: "field", boost: 0 });

function mount(value = "", openOnFocus = false) {
  const onEnter = vi.fn();
  const onEscape = vi.fn();
  const suggest = (draft: string, at: number) => {
    const from = draft.slice(0, at).search(/[\w.]*$/);
    return { from, to: at, items: [item("local.message"), item("local.count"), item("contains", "contains(…, …)")] };
  };
  render(SuggestInput, { props: { value, label: "Value", suggest, openOnFocus, onEnter, onEscape } });
  return { input: screen.getByRole("textbox") as HTMLInputElement, onEnter, onEscape };
}

async function type(input: HTMLInputElement, value: string): Promise<void> {
  input.focus();
  await fireEvent.input(input, { target: { value } });
}

describe("SuggestInput (A-47)", () => {
  it("offers what matches the word being typed and takes it with Enter or Tab", async () => {
    const { input, onEnter } = mount();
    await type(input, "local.me");
    expect(screen.getAllByRole("option").map((o) => o.textContent?.trim())).toEqual(["local.message"]);
    await fireEvent.keyDown(input, { key: "Enter" });
    expect(input.value).toBe("local.message");
    expect(onEnter).not.toHaveBeenCalled();
    // Nothing left to complete: Enter saves.
    await fireEvent.keyDown(input, { key: "Enter" });
    expect(onEnter).toHaveBeenCalledOnce();
  });

  it("chooses with the arrows and leaves the blanks of a call to fill in", async () => {
    const { input } = mount("", true);
    await fireEvent.focus(input);
    expect(screen.getAllByRole("option")).toHaveLength(3);
    await fireEvent.keyDown(input, { key: "ArrowUp" });
    await fireEvent.keyDown(input, { key: "Tab" });
    expect(input.value).toBe("contains(, )");
    await Promise.resolve();
    expect(input.selectionStart).toBe("contains(".length);
  });

  it("closes the list with Escape first, then cancels", async () => {
    const { input, onEscape } = mount();
    await type(input, "lo");
    await fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(onEscape).not.toHaveBeenCalled();
    await fireEvent.keyDown(input, { key: "Escape" });
    expect(onEscape).toHaveBeenCalledOnce();
  });

  it("saves on Enter when a finished word is typed", async () => {
    const { input, onEnter } = mount();
    await type(input, "local.count");
    await fireEvent.keyDown(input, { key: "Enter" });
    expect(onEnter).toHaveBeenCalledOnce();
  });
});
