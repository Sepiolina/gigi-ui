import { describe, expect, it } from "vitest";
import type { StationView, WidgetView } from "@gembarq/ir-types/edit";
import { LocalEngineClient } from "../engine/client.js";
import { loadWasm, readRepoFile, wasmAvailable } from "../test-utils.js";
import { DocumentStore, type StoreEvent } from "./store.js";
import { applyEdits } from "./edits.js";
import { FakeEngine } from "./fake-engine.js";

function track(store: DocumentStore) {
  const events: StoreEvent[] = [];
  store.subscribe((e) => events.push(e));
  // A mirror of the text view: applies every change that did not come from the editor.
  let mirror = store.text;
  store.subscribe((e) => {
    if (e.type === "text" && e.change.origin !== "editor") mirror = applyEdits(mirror, e.change.edits);
    if (e.type === "text" && e.change.origin === "editor") mirror = applyEdits(mirror, e.change.edits);
  });
  return { events, mirror: () => mirror };
}

describe("DocumentStore (scripted engine)", () => {
  it("sends text edits in order and publishes the snapshot when idle", async () => {
    const engine = new FakeEngine();
    const store = await DocumentStore.open(engine, "mem://a", "abc");
    const { events } = track(store);
    store.editorChange([{ from: 3, to: 3, insert: "d" }]);
    store.editorChange([{ from: 4, to: 4, insert: "e" }]);
    expect(store.text).toBe("abcde");
    expect(store.busy).toBe(true);
    await store.settled();
    expect(engine.text).toBe("abcde");
    expect(store.version).toBe(2);
    expect(store.snapshot.version).toBe(2);
    expect(events.filter((e) => e.type === "snapshot")).toHaveLength(1);
    expect(store.dirty).toBe(true);
    store.markSaved();
    expect(store.dirty).toBe(false);
  });

  it("rebases a command over typing done while the worker was busy", async () => {
    const engine = new FakeEngine();
    const store = await DocumentStore.open(engine, "mem://a", "0123456789");
    const t = track(store);
    engine.hold();
    const pending = store.command({ kind: "insert_stmt", block: { path: "x", version: 0 }, index: 5, stmtSrc: "CMD" });
    // Typing lands before and after the command's insert point while it is in flight.
    store.editorChange([{ from: 0, to: 0, insert: "<" }]);
    store.editorChange([{ from: 11, to: 11, insert: ">" }]);
    engine.release();
    const res = await pending;
    expect(res.ok).toBe(true);
    await store.settled();
    expect(store.text).toBe("<01234CMD56789>");
    expect(engine.text).toBe(store.text);
    expect(t.mirror()).toBe(store.text);
  });

  it("refuses index paths from an older version (stale) but keeps going", async () => {
    const engine = new FakeEngine();
    const store = await DocumentStore.open(engine, "mem://a", "abcdef");
    const node = { path: "1-3", version: store.snapshot.version };
    store.editorChange([{ from: 6, to: 6, insert: "g" }]);
    const res = await store.command({ kind: "delete_node", node });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("stale_version");
    expect(store.text).toBe("abcdefg");
    const again = await store.command({ kind: "delete_node", node: { path: "1-3", version: store.snapshot.version } });
    expect(again.ok).toBe(true);
    expect(store.text).toBe("adefg");
  });

  it("has one undo stack for typing and commands", async () => {
    let now = 0;
    const engine = new FakeEngine();
    const store = await DocumentStore.open(engine, "mem://a", "ab", { now: () => now });
    const t = track(store);
    store.editorChange([{ from: 2, to: 2, insert: "c" }]);
    now += 100;
    store.editorChange([{ from: 3, to: 3, insert: "d" }]); // merged with the previous keystroke
    await store.command({ kind: "insert_stmt", block: { path: "x", version: 0 }, index: 0, stmtSrc: ">" });
    expect(store.text).toBe(">abcd");
    expect(store.undoTitle).toBe("insert_stmt");
    expect(store.undo()).toBe(true);
    expect(store.text).toBe("abcd");
    expect(store.undo()).toBe(true);
    expect(store.text).toBe("ab");
    expect(store.canUndo).toBe(false);
    expect(store.redo()).toBe(true);
    expect(store.text).toBe("abcd");
    await store.settled();
    expect(engine.text).toBe("abcd");
    expect(t.mirror()).toBe("abcd");
    // A new change clears redo.
    store.editorChange([{ from: 0, to: 0, insert: "z" }]);
    expect(store.canRedo).toBe(false);
  });

  it("reloads external changes as one undoable step", async () => {
    const engine = new FakeEngine();
    const store = await DocumentStore.open(engine, "mem://a", "one two three");
    const cursor = await store.reload("one 2 three", 10);
    expect(store.text).toBe("one 2 three");
    expect(cursor).toBe(8);
    expect(engine.text).toBe("one 2 three");
    expect(store.undoTitle).toBe("Reload from disk");
    store.undo();
    await store.settled();
    expect(engine.text).toBe("one two three");
  });

  it("formats as one step", async () => {
    const engine = new FakeEngine();
    const store = await DocumentStore.open(engine, "mem://a", "a   b");
    const res = await store.format();
    expect(res).toEqual({ ok: true, changed: true });
    expect(store.text).toBe("a b");
    expect(await store.format()).toEqual({ ok: true, changed: false });
    store.undo();
    expect(store.text).toBe("a   b");
  });

  it("resyncs if the engine refuses a text change", async () => {
    const engine = new FakeEngine();
    const store = await DocumentStore.open(engine, "mem://a", "abc");
    engine.version = 41; // the engine moved on behind the store's back
    store.editorChange([{ from: 0, to: 0, insert: "x" }]);
    await store.settled();
    expect(engine.log).toContain("text stale 0");
    expect(engine.text).toBe("xabc");
    store.editorChange([{ from: 4, to: 4, insert: "y" }]);
    await store.settled();
    expect(engine.text).toBe("xabcy");
  });
});

function findWidget(stations: StationView[], station: string, id: string): WidgetView | undefined {
  const walk = (ws: WidgetView[]): WidgetView | undefined => {
    for (const w of ws) {
      if (w.id === id) return w;
      const c = walk(w.children);
      if (c) return c;
    }
    return undefined;
  };
  return walk(stations.find((s) => s.name === station)?.widgets ?? []);
}

describe.runIf(wasmAvailable)("DocumentStore (gembarq-wasm engine)", () => {
  const src = () => readRepoFile("examples/mes_station_rest.gembarq");

  it("interleaves text edits and Inspector commands on Reference App 1", async () => {
    const client = new LocalEngineClient(loadWasm());
    const uri = "file:///mes_station_rest.gembarq";
    const store = await DocumentStore.open(client, uri, src());
    const t = track(store);
    expect(store.snapshot.parseOk).toBe(true);
    const signIn = findWidget(store.snapshot.view.stations, "Login", "sign_in");
    expect(signIn).toBeDefined();
    const nodeV0 = signIn!.node;

    // Type a comment at the top, then edit a prop through a NodeRef from version 0.
    store.editorChange([{ from: 0, to: 0, insert: "// edited in Studio\n" }]);
    const res = await store.command({ kind: "set_prop", node: nodeV0, prop: "text", exprSrc: '"เริ่มกะ"' });
    expect(res.ok, JSON.stringify(res)).toBe(true);
    await store.settled();
    expect(client.textOf(uri)).toBe(store.text);
    expect(t.mirror()).toBe(store.text);
    const before = src().split("\n");
    const after = store.text.split("\n").slice(1);
    expect(after.filter((l, i) => l !== before[i])).toHaveLength(1);

    // Index paths are only valid at their own version.
    const heading = store.snapshot.view.stations[0]!.widgets[0]!.children[0]!;
    expect(heading.node.path).toMatch(/\/\d+$/);
    store.editorChange([{ from: 0, to: 0, insert: "\n" }]);
    const stale = await store.command({ kind: "set_prop", node: heading.node, prop: "span", exprSrc: "6" });
    expect(stale.ok).toBe(false);
    if (!stale.ok) expect(stale.reason).toBe("stale_version");

    // Undo everything back to the file on disk.
    while (store.canUndo) store.undo();
    await store.settled();
    expect(store.text).toBe(src());
    expect(client.textOf(uri)).toBe(src());
    expect(store.dirty).toBe(false);
  });

  it("refuses commands while the text has syntax errors, and keeps the last good view", async () => {
    const client = new LocalEngineClient(loadWasm());
    const store = await DocumentStore.open(client, "file:///a.gembarq", src());
    const stations = store.snapshot.view.stations.length;
    store.editorChange([{ from: store.text.length, to: store.text.length, insert: "station {{" }]);
    await store.settled();
    expect(store.visualReadOnly).toBe(true);
    expect(store.snapshot.view.stations).toHaveLength(stations);
    expect(store.snapshot.diagnostics.some((d) => d.code === "syntax")).toBe(true);
    const res = await store.command({
      kind: "upsert_state_field",
      scope: "global",
      field: { name: "x", typeSrc: "Int", initSrc: "0" },
    });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.reason).toBe("text_has_errors");
    store.undo();
    await store.settled();
    expect(store.visualReadOnly).toBe(false);
  });

  it("restores the cursor by semantic path after an external change", async () => {
    const client = new LocalEngineClient(loadWasm());
    const store = await DocumentStore.open(client, "file:///a.gembarq", src());
    const text = store.text;
    const at = text.indexOf("#sign_in") + 3;
    const external = "// pulled from git\n// another line\n" + text;
    const cursor = await store.reload(external, at);
    expect(cursor).toBe(at + external.length - text.length);
    expect(store.text).toBe(external);
  });

  it("formats through the engine", async () => {
    const client = new LocalEngineClient(loadWasm());
    const messy = src().replace("app \"MES", "app    \"MES");
    const store = await DocumentStore.open(client, "file:///a.gembarq", messy);
    const res = await store.format();
    expect(res).toEqual({ ok: true, changed: true });
    expect(store.text).toBe(src());
  });
});

describe("strict checks (A-36)", () => {
  it("reports W50xx warnings as errors and leaves other warnings alone", async () => {
    const { withStrict, isStrictCode } = await import("./store.js");
    expect(isStrictCode("W5001")).toBe(true);
    expect(isStrictCode("W4004")).toBe(false);
    const span = { from: 0, to: 1 };
    const base = { id: "", message: "m", span, notes: [], fixits: [] };
    const snap = {
      diagnostics: [
        { ...base, code: "W5001", severity: "warning" },
        { ...base, code: "W4004", severity: "warning" },
      ],
    } as unknown as import("@gembarq/ir-types/edit").Snapshot;
    const out = withStrict(snap);
    expect(out.diagnostics.map((d) => d.severity)).toEqual(["error", "warning"]);
    expect(snap.diagnostics[0]!.severity).toBe("warning");
    const clean = { diagnostics: [{ ...base, code: "E2001", severity: "error" }] } as unknown as import("@gembarq/ir-types/edit").Snapshot;
    expect(withStrict(clean)).toBe(clean);
  });
});
