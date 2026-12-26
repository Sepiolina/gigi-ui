import { describe, expect, it } from "vitest";
import { asFailure, failureText, newsOf } from "./updates.js";

describe("the news of a release (A-77)", () => {
  it("is what stands above the files, as plain text", () => {
    const notes = [
      "<!-- made by hand -->",
      "Faster and **calmer**.",
      "",
      "## What's new",
      "- Tables sort, see [the guide](https://example.com/x)",
      "  by any heading",
      "* `Ctrl+K` finds everything",
      "",
      "![x](javascript:alert(1)) <img src=x onerror=1>",
      "",
      "## Files",
      "- not news",
    ].join("\r\n");
    expect(newsOf(notes)).toEqual([
      { kind: "text", text: "Faster and calmer." },
      { kind: "heading", text: "What's new" },
      { kind: "item", text: "Tables sort, see the guide by any heading" },
      { kind: "item", text: "Ctrl+K finds everything" },
      { kind: "text", text: "x) <img src=x onerror=1>" },
    ]);
    expect(newsOf("| File | |\n| --- | --- |")).toEqual([]);
    expect(newsOf("")).toEqual([]);
  });

  it("says what went wrong and what to do", () => {
    expect(failureText(asFailure({ kind: "offline" }))).toContain("internet connection");
    expect(failureText(asFailure({ kind: "disk", detail: "no space left" }))).toContain("no space left");
    expect(failureText(asFailure(new Error("odd")))).toContain("odd");
    for (const kind of ["busy", "damaged", "stopped", "nothing", "answer", "install"] as const) expect(failureText({ kind, detail: "x" } as never)).not.toBe("");
  });
});
