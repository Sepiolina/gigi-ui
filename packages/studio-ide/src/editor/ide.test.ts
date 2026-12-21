import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { LocalEngineClient } from "../engine/client.js";
import { DocumentStore } from "../document/store.js";
import { loadWasm, readRepoFile, wasmAvailable } from "../test-utils.js";
import { closingBracket, completionSource, toCompletion, toSnippet } from "./ide.js";

describe("code editor suggestions (A-47)", () => {
  it("turns blanks into snippet stops", () => {
    expect(toSnippet("set … = …")).toBe("set ${1} = ${2}");
    expect(toCompletion({ label: "x", insert: "x", kind: "field", detail: "text", boost: 3 }, 2)).toMatchObject({ label: "x", type: "field", detail: "text", boost: -2 });
  });

  it("finds the closing bracket past texts and comments", () => {
    const src = 'on a { toast.info("}") // }\n  { } }';
    expect(closingBracket(src, 5)).toBe(src.length - 1);
    expect(closingBracket("on a {", 5)).toBe(-1);
  });
});

describe.runIf(wasmAvailable)("completionSource", () => {
  it("offers names in scope, stays quiet in empty places, and knows words of the file", async () => {
    const text = readRepoFile("examples/mes_station_rest.gembarq");
    const store = await DocumentStore.open(new LocalEngineClient(loadWasm()), "file:///a.gembarq", text);
    const at = (marker: string, typed: string) => {
      const pos = text.indexOf(marker);
      const doc = text.slice(0, pos) + typed + text.slice(pos);
      return completionSource(store)(new CompletionContext(EditorState.create({ doc }), pos + typed.length, false));
    };
    const marker = "set local.phase = Phase.Submitting";
    expect(at(marker, "set local.me")?.options.map((o) => o.label)).toContain("message");
    expect(at(marker, "")).toBeNull();
    expect(at(marker, "set local.phase = Phase.")?.options.map((o) => o.label)).toContain("Pass");
  });
});
