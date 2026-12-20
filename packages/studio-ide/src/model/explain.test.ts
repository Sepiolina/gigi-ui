import { describe, expect, it } from "vitest";
import { parseExplain } from "./explain.js";

describe("parseExplain", () => {
  it("splits title, text, headings and code", () => {
    const md = "# E4003: goto an unknown screen\n\n`goto` needs a\nstation.\n\n## Example\n\n```gembarq\ngoto Shopfloor\n```\n";
    expect(parseExplain(md)).toEqual([
      { kind: "title", text: "E4003: goto an unknown screen" },
      { kind: "text", text: "`goto` needs a station." },
      { kind: "heading", text: "Example" },
      { kind: "code", text: "goto Shopfloor" },
    ]);
  });
});
