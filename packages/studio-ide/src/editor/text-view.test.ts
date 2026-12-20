import { describe, expect, it } from "vitest";
import { FakeEngine } from "../document/fake-engine.js";
import { DocumentStore } from "../document/store.js";
import { LocalEngineClient } from "../engine/client.js";
import { loadWasm, readRepoFile, wasmAvailable } from "../test-utils.js";
import { toLintDiagnostics } from "./diagnostics.js";
import { tokenRanges } from "./semantic.js";
import { createTextView, describeSymbol } from "./text-view.js";

describe("semantic tokens", () => {
  it("decodes quadruples with modifiers and skips bad tokens", () => {
    const legend = { tokenTypes: ["keyword", "stateField"], tokenModifiers: ["declaration", "readonly"] };
    const ranges = tokenRanges([0, 3, 0, 0, 4, 5, 1, 3, 9, 1, 7, 0, 20, 5, 0, 0], legend, 12);
    expect(ranges).toEqual([
      { from: 0, to: 3, className: "tok-keyword" },
      { from: 4, to: 9, className: "tok-stateField tok-mod-declaration tok-mod-readonly" },
    ]);
  });
});

describe("diagnostics", () => {
  it("maps fix-its to quick-fix actions", () => {
    const fixes: Array<[string, number]> = [];
    const out = toLintDiagnostics(
      [
        {
          id: "E3001@5-9#0",
          code: "E3001",
          severity: "error",
          message: "non-exhaustive match",
          span: { from: 5, to: 9 },
          notes: ["missing: Phase.Fail"],
          fixits: ["Add missing arms"],
        },
        { id: "W1@0-1#0", code: "W4011", severity: "warning", message: "w", span: { from: 0, to: 99 } },
      ],
      20,
      (id, i) => fixes.push([id, i]),
    );
    expect(out[0]).toMatchObject({ from: 5, to: 9, severity: "error", source: "E3001" });
    expect(out[0]!.message).toContain("missing: Phase.Fail");
    expect(out[1]).toMatchObject({ to: 20, severity: "warning" });
    out[0]!.actions![0]!.apply(undefined as never, 5, 9);
    expect(fixes).toEqual([["E3001@5-9#0", 0]]);
  });

  it("describes symbols for hovers", () => {
    expect(describeSymbol({ kind: "local", name: "phase", station: "ShopFloor" }, 4)).toBe(
      "local phase in ShopFloor · 4 occurrences",
    );
  });
});

describe("text view", () => {
  it("sends typing to the store and applies store changes (undo, commands)", async () => {
    const engine = new FakeEngine();
    const store = await DocumentStore.open(engine, "mem://a", "hello");
    const parent = document.createElement("div");
    document.body.append(parent);
    const tv = createTextView({ parent, store });
    tv.view.dispatch({ changes: { from: 5, insert: " world" }, userEvent: "input.type" });
    expect(store.text).toBe("hello world");
    await store.command({ kind: "insert_stmt", block: { path: "", version: 0 }, index: 0, stmtSrc: "> " });
    expect(tv.view.state.doc.toString()).toBe("> hello world");
    store.undo();
    store.undo();
    expect(tv.view.state.doc.toString()).toBe("hello");
    await store.settled();
    expect(engine.text).toBe("hello");
    tv.destroy();
  });

  it.runIf(wasmAvailable)("shows engine diagnostics and highlights", async () => {
    const client = new LocalEngineClient(loadWasm());
    const store = await DocumentStore.open(client, "file:///a.gembarq", readRepoFile("examples/mes_station_rest.gembarq"));
    const parent = document.createElement("div");
    document.body.append(parent);
    const tv = createTextView({ parent, store });
    expect(parent.querySelector(".tok-keyword")).not.toBeNull();
    tv.destroy();
  });
});
