import { describe, expect, it } from "vitest";
import { DocumentStore } from "../document/store.js";
import { LocalEngineClient } from "../engine/client.js";
import { loadWasm, wasmAvailable } from "../test-utils.js";
import { copyPiece } from "./piece-copy.js";

const SRC = `app "Copy" version "0.1.0" start Main

station Main {
  title = "Main"

  local {
    qty: Int = 5
    lot: String = ""
  }

  layout {
    Grid(gap: 16) {
      NumberInput#qty(label: "Quantity", bind: local.qty)
      Text(text: "You typed {local.qty} of {local.lot}")
      Button#send(text: "Send", disabled: local.qty == 0)
    }
  }
}
`;

describe.runIf(wasmAvailable)("a copy of a piece (A-67)", () => {
  it("has names and values of its own, also inside a box", async () => {
    const store = await DocumentStore.open(new LocalEngineClient(await loadWasm()), "file:///c.gembarq", SRC);
    const view = store.snapshot.view;
    const main = view.stations[0]!;
    const grid = main.widgets[0]!;

    const one = copyPiece(grid.children[0]!, view, main);
    expect(one.widget).toMatchObject({ kind: "NumberInput", id: "qty2" });
    expect(one.widget.props).toContainEqual({ name: "bind", exprSrc: "local.qty2" });
    expect(one.fields).toEqual([{ name: "qty2", typeSrc: "Int", initSrc: "5" }]);

    const all = copyPiece(grid, view, main);
    expect(all.fields.map((f) => f.name)).toEqual(["qty2"]);
    expect(all.widget.children?.map((c) => c.id)).toEqual(["qty2", undefined, "send2"]);
    // What stands in the copy speaks of the copy; a value from outside it stays shared.
    expect(all.widget.children?.[1]?.props?.[0]?.exprSrc).toBe('"You typed {local.qty2} of {local.lot}"');
    expect(all.widget.children?.[2]?.props).toContainEqual({ name: "disabled", exprSrc: "local.qty2 == 0" });

    const res = await store.command({ kind: "insert_widget", parent: grid.node, index: 1, widget: one.widget });
    expect(res.ok).toBe(true);
    for (const field of one.fields) expect((await store.command({ kind: "upsert_state_field", scope: { station: "Main" }, field })).ok).toBe(true);
    await store.settled();
    expect(store.snapshot.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    await store.close();
  });
});
