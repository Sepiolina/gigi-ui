import { MessageChannel } from "node:worker_threads";
import { describe, expect, it } from "vitest";
import { FakeEngine } from "../document/fake-engine.js";
import { DocumentStore } from "../document/store.js";
import { LocalEngineClient } from "./client.js";
import { serveEngine, WorkerEngineClient, type Endpoint } from "./rpc.js";
import { loadWasm, readRepoFile, wasmAvailable } from "../test-utils.js";

function channel(): { worker: Endpoint; main: Endpoint; close: () => void } {
  const { port1, port2 } = new MessageChannel();
  port1.start();
  port2.start();
  return {
    worker: port1 as unknown as Endpoint,
    main: port2 as unknown as Endpoint,
    close: () => {
      port1.close();
      port2.close();
    },
  };
}

describe("engine worker protocol", () => {
  it("answers requests in order and reports errors", async () => {
    const ch = channel();
    const engine = new FakeEngine();
    serveEngine(ch.worker, engine);
    const client = new WorkerEngineClient(ch.main, ch.close);
    const store = await DocumentStore.open(client, "mem://a", "abc");
    store.editorChange([{ from: 3, to: 3, insert: "d" }]);
    const res = await store.command({ kind: "insert_stmt", block: { path: "", version: 0 }, index: 0, stmtSrc: ">" });
    expect(res.ok).toBe(true);
    expect(engine.text).toBe(">abcd");
    expect(engine.log).toEqual(["open", "text v1", "cmd v2"]);
    await expect(
      (client as unknown as { call(m: string): Promise<unknown> }).call("nope"),
    ).rejects.toThrow(/unknown engine method/);
    client.dispose();
  });

  it("fails every request when the engine cannot load", async () => {
    const ch = channel();
    serveEngine(ch.worker, Promise.reject(new Error("no wasm")));
    const client = new WorkerEngineClient(ch.main, ch.close);
    await expect(client.open("mem://a", "")).rejects.toThrow(/engine failed to load: no wasm/);
    await expect(client.legend()).rejects.toThrow(/no wasm/);
    client.dispose();
  });

  it.runIf(wasmAvailable)("serves the real engine", async () => {
    const ch = channel();
    serveEngine(ch.worker, new LocalEngineClient(loadWasm()));
    const client = new WorkerEngineClient(ch.main, ch.close);
    const store = await DocumentStore.open(client, "file:///b.gembarq", readRepoFile("examples/tool_batch_processor.gembarq"));
    expect(store.snapshot.parseOk).toBe(true);
    expect(store.legend.tokenTypes).toContain("widget");
    expect(store.snapshot.semanticTokens.length % 4).toBe(0);
    client.dispose();
  });
});
