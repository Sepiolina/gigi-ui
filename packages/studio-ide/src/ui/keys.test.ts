import { describe, expect, it } from "vitest";
import { historyKeyOf, isTextEntry } from "./keys.js";

const key = (k: string, mods: Partial<Record<"ctrlKey" | "metaKey" | "shiftKey" | "altKey", boolean>> = {}) => ({
  key: k,
  ctrlKey: false,
  metaKey: false,
  shiftKey: false,
  altKey: false,
  ...mods,
});

describe("shell keys (A-32)", () => {
  it("maps Ctrl/Cmd+Z to undo and Ctrl+Y or Ctrl+Shift+Z to redo", () => {
    expect(historyKeyOf(key("z", { ctrlKey: true }))).toBe("undo");
    expect(historyKeyOf(key("Z", { metaKey: true }))).toBe("undo");
    expect(historyKeyOf(key("y", { ctrlKey: true }))).toBe("redo");
    expect(historyKeyOf(key("Z", { ctrlKey: true, shiftKey: true }))).toBe("redo");
    expect(historyKeyOf(key("z"))).toBeNull();
    expect(historyKeyOf(key("z", { ctrlKey: true, altKey: true }))).toBeNull();
    expect(historyKeyOf(key("s", { ctrlKey: true }))).toBeNull();
  });

  it("leaves keys to fields that are being typed in", () => {
    const text = document.createElement("input");
    expect(isTextEntry(text)).toBe(true);
    text.readOnly = true;
    expect(isTextEntry(text)).toBe(false);

    const box = document.createElement("input");
    box.type = "checkbox";
    expect(isTextEntry(box)).toBe(false);

    const area = document.createElement("textarea");
    expect(isTextEntry(area)).toBe(true);

    const editor = document.createElement("div");
    editor.className = "cm-editor";
    const line = document.createElement("span");
    editor.append(line);
    document.body.append(editor);
    expect(isTextEntry(line)).toBe(true);

    expect(isTextEntry(document.createElement("button"))).toBe(false);
    expect(isTextEntry(null)).toBe(false);
  });
});
