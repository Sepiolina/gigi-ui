import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { HttpRequestSpec } from "@gembarq/host-bridge";
import { describe, expect, it } from "vitest";
import type { SseEvent, SseSpec } from "@gembarq/host-bridge";
import {
  createMockSimInfo,
  jsonPlace,
  jsonProblem,
  mocksFileName,
  MockHost,
  NETWORKS,
  parseScenarioFile,
  type MockActivity,
  type MockScenarioFile,
} from "./index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..", "..");

function makeSpec(overrides: Partial<HttpRequestSpec> = {}): HttpRequestSpec {
  return {
    reqId: 1,
    scopeId: "station:ShopFloor#1",
    epoch: 1,
    runId: 1,
    api: "Mes",
    endpoint: "scan",
    method: "POST",
    path: "/scans",
    query: {},
    headers: {},
    body: { kind: "json", value: { serial: "SN-001" } },
    responseKind: "json",
    timeoutMs: 5000,
    idempotent: false,
    auth: { kind: "none" },
    ...overrides,
  };
}

describe("documents in Preview (A-56)", () => {
  const read = async (h: MockHost, source: Parameters<MockHost["documentOpen"]>[0]): Promise<string> => {
    const signal = new AbortController().signal;
    const info = await h.documentOpen(source, signal);
    const bytes = await h.documentRead(info.id, 0, info.size, signal);
    expect(bytes.length).toBe(info.size);
    return `${info.name}: ${new TextDecoder("latin1").decode(bytes)}`;
  };

  it("shows the app's own files, and a made-up one for what a server would send", async () => {
    const h = new MockHost({
      scenarioFile: { scenarios: { default: {} } },
      asset: async (p) => (p === "wi/a.pdf" ? new TextEncoder().encode("%PDF-real") : null),
    });
    expect(await read(h, { kind: "asset", path: "wi/a.pdf" })).toBe("a.pdf: %PDF-real");
    expect(await read(h, { kind: "file", fileId: "asset:wi/a.pdf" })).toBe("a.pdf: %PDF-real");
    await expect(read(h, { kind: "asset", path: "b.pdf" })).rejects.toThrow("b.pdf");
    expect(await read(h, { kind: "file", fileId: "from-server" })).toContain("Sample page 1 of 3");
    expect(await h.assetUrl("x.png")).toBeNull();
    expect(await h.assetUrl("wi/a.pdf")).toMatch(/^data:.*;base64,JVBERi1yZWFs$/);
  });
});

describe("@gembarq/mock-sim", () => {
  it("creates mock simulator metadata linked to IR version", () => {
    expect(createMockSimInfo()).toEqual({
      irVersion: 1,
      host: { kind: "mock", irVersion: 1 },
    });
  });

  it("matches glob rules, switches scenarios live, and supports forced one-shot faults", async () => {
    const scenarios = JSON.parse(
      fs.readFileSync(path.join(repoRoot, "examples", "mes_station_rest.mocks.json"), "utf8"),
    ) as MockScenarioFile;

    // Use immediate virtual scheduler so latency_ms doesn't slow down unit tests.
    const host = new MockHost({
      scenarioFile: scenarios,
      initialScenario: "happy_path",
      schedule: (fn) => fn(),
    });
    const ac = new AbortController();

    // Normal serial -> Passed
    const passRes = await host.httpRequest(makeSpec({ body: { kind: "json", value: { serial: "SN-100" } } }), ac.signal);
    expect(passRes.ok).toBe(true);
    if (passRes.ok) {
      expect((passRes.body as { verdict: string }).verdict).toBe("PASSED");
    }

    // SN-FAIL* glob -> Failed
    const failRes = await host.httpRequest(makeSpec({ body: { kind: "json", value: { serial: "SN-FAIL-99" } } }), ac.signal);
    expect(failRes.ok).toBe(true);
    if (failRes.ok) {
      expect((failRes.body as { verdict: string }).verdict).toBe("FAILED");
    }

    // Force one-shot 409 status
    host.forceNextResponse("Mes.scan", { status: 409, body: "Duplicate" });
    const dupRes = await host.httpRequest(makeSpec(), ac.signal);
    expect(dupRes).toEqual({ ok: false, error: { tag: "Status", code: 409, body: "Duplicate" } });

    // Next call reverts to happy_path
    const nextRes = await host.httpRequest(makeSpec(), ac.signal);
    expect(nextRes.ok && nextRes.status).toBe(200);

    // Switch live to mes_down -> Timeout fault via wildcard Mes.*
    host.setScenario("mes_down");
    const downRes = await host.httpRequest(makeSpec(), ac.signal);
    expect(downRes.ok).toBe(false);
    if (!downRes.ok) {
      expect(downRes.error.tag).toBe("Timeout");
    }
  });

  it("uses up a case with `times`, skips one that is off, and says which one answered (A-72)", async () => {
    const file: MockScenarioFile = {
      scenarios: {
        a: {
          "Mes.items": [
            { name: "Old", off: true, status: 500 },
            { name: "Starting up", status: 503, times: 2 },
            { status: 200, body: "ready" },
          ],
          "Mes.scan": [{ off: true, status: 500 }],
        },
      },
    };
    const host = new MockHost({ scenarioFile: file, schedule: (fn) => fn(), sample: () => ({ status: 200, body: "made up" }) });
    const places: unknown[] = [];
    host.onActivity((a) => a.kind === "call" && places.push(a.rule?.index));
    const signal = new AbortController().signal;
    const get = makeSpec({ endpoint: "items", method: "GET" });

    // Two tries fail, the third works: a retry gets through.
    expect(await host.httpRequest({ ...get, retry: { max: 2, backoffMs: 10 } }, signal)).toMatchObject({ ok: true, body: "ready" });
    // Used up until the scenario is picked again.
    expect(await host.httpRequest(get, signal)).toMatchObject({ ok: true });
    host.setScenario("a");
    expect(await host.httpRequest(get, signal)).toMatchObject({ ok: false, error: { code: 503 } });
    // With every case off it is as if nobody had written one.
    expect(await host.httpRequest(makeSpec(), signal)).toMatchObject({ ok: true, body: "made up" });
    expect(places).toEqual([2, 2, 1, undefined]);
    expect(parseScenarioFile(JSON.stringify(file)).ok).toBe(true);
    expect(parseScenarioFile('{"scenarios":{"a":{"Mes.scan":[{"times":0,"off":1,"name":2}]}}}')).toMatchObject({ ok: false, errors: { length: 3 } });
  });

  it("behaves like a slow, a shaky and an unplugged network (A-72)", async () => {
    const waits: number[] = [];
    const make = (name: keyof typeof NETWORKS): MockHost => {
      waits.length = 0;
      const host = new MockHost({ scenarioFile: { scenarios: { a: { "*": [{ status: 200, body: 1 }] } } }, schedule: (fn, ms) => (waits.push(ms), fn()) });
      host.setNetwork(NETWORKS[name]);
      return host;
    };
    const signal = new AbortController().signal;
    const calls = async (host: MockHost, n: number, over: Partial<HttpRequestSpec> = {}): Promise<boolean[]> => {
      const out: boolean[] = [];
      for (let i = 0; i < n; i++) out.push((await host.httpRequest(makeSpec(over), signal)).ok);
      return out;
    };
    expect(await calls(make("wifi"), 20)).not.toContain(false);
    expect(Math.min(...waits)).toBeGreaterThanOrEqual(300);
    expect(Math.max(...waits)).toBeLessThanOrEqual(1200);
    expect(new Set(waits).size).toBeGreaterThan(10);
    const first = [...waits];
    await calls(make("wifi"), 20);
    expect(waits).toEqual(first);

    expect(await calls(make("shaky"), 4)).toEqual([true, true, true, false]);
    // A read that is tried again gets through.
    expect(await calls(make("shaky"), 6, { method: "GET", retry: { max: 1, backoffMs: 1 } })).not.toContain(false);
    expect(await calls(make("offline"), 2)).toEqual([false, false]);
    // Slower than the app waits.
    expect(await make("slow").httpRequest(makeSpec({ timeoutMs: 1000 }), signal)).toEqual({ ok: false, error: { tag: "Timeout" } });

    const events: string[] = [];
    make("offline").sseOpen({ streamId: 1, scopeId: "s", api: "Mes", endpoint: "log", path: "/", query: {}, headers: {}, auth: { kind: "none" } } as unknown as SseSpec, (e) => events.push(e.kind), signal);
    await new Promise((r) => setTimeout(r, 0));
    expect(events).toEqual(["error", "closed"]);
  });

  it("answers like the Instancer: timeout, retries and refusals (A-48)", async () => {
    const waits: number[] = [];
    const host = new MockHost({
      scenarioFile: { scenarios: { a: { "Mes.items": [{ status: 503, body: { why: "restart" } }], "Mes.scan": [{ status: 503 }] } } },
      schedule: (fn, ms) => {
        waits.push(ms);
        fn();
      },
      sample: (_api, endpoint) => (endpoint === "fresh" ? { status: 200, body: "made up" } : undefined),
    });
    const activity: MockActivity[] = [];
    host.onActivity((a) => a.kind !== "call" && activity.push(a));
    const signal = new AbortController().signal;
    const retry = { max: 2, backoffMs: 250 };
    const get = makeSpec({ endpoint: "items", method: "GET", retry });

    // Safe to repeat: three tries, the wait doubles, and the refusal carries its body as text.
    expect(await host.httpRequest(get, signal)).toEqual({ ok: false, error: { tag: "Status", code: 503, body: '{"why":"restart"}' } });
    expect(waits).toEqual([250, 500]);
    expect(activity.map((a) => a.kind === "response" && a.attempt?.n)).toEqual([1, 2, 3]);

    // A POST is sent once, unless the app says it is idempotent.
    activity.length = 0;
    await host.httpRequest(makeSpec({ retry }), signal);
    expect(activity).toHaveLength(1);
    await host.httpRequest(makeSpec({ retry, idempotent: true }), signal);
    expect(activity).toHaveLength(4);

    // One forced answer covers every try, so the app sees it.
    host.forceNextResponse("Mes.items", { fault: "network" });
    expect(await host.httpRequest(get, signal)).toMatchObject({ ok: false, error: { tag: "Network" } });
    // 404 and 409 are answers, not outages.
    activity.length = 0;
    host.forceNextResponse("Mes.items", { status: 404 });
    expect(await host.httpRequest(get, signal)).toEqual({ ok: false, error: { tag: "Status", code: 404, body: "" } });
    expect(activity).toHaveLength(1);

    // Slower than the timeout is a timeout, after the timeout.
    waits.length = 0;
    host.forceNextResponse("Mes.scan", { status: 200, latency_ms: 9000 });
    expect(await host.httpRequest(makeSpec(), signal)).toEqual({ ok: false, error: { tag: "Timeout" } });
    expect(waits).toEqual([5000]);

    // Made-up answers only where nobody wrote one.
    expect(await host.httpRequest(makeSpec({ endpoint: "fresh" }), signal)).toMatchObject({ ok: true, body: "made up" });
    expect(activity.at(-1)).toMatchObject({ sample: true });
    expect(await host.httpRequest(makeSpec({ endpoint: "other" }), signal)).toMatchObject({ ok: false, error: { tag: "Network" } });
  });

  it("loads tool_batch_processor.mocks.json and serves virtual files", async () => {
    const scenarios = JSON.parse(
      fs.readFileSync(path.join(repoRoot, "examples", "tool_batch_processor.mocks.json"), "utf8"),
    ) as MockScenarioFile;
    const host = new MockHost({
      scenarioFile: scenarios,
      initialScenario: "happy_path",
      schedule: (fn) => fn(),
    });
    const ac = new AbortController();

    const files = await host.dialogOpen(
      { scopeId: "station:Processor#1", epoch: 1, filters: [], multiple: true },
      ac.signal,
    );
    expect(files && files.length).toBe(1);
    expect(files?.[0]?.name).toBe("batch_ok.csv");

    const upload = await host.httpRequest(
      makeSpec({ api: "Tools", endpoint: "upload", path: "/batches" }),
      ac.signal,
    );
    expect(upload.ok && (upload.body as { id: string }).id).toBe("JOB-101");
  });

  it("validates the reference scenario files and reports precise errors", () => {
    for (const f of [
      "mes_station_rest.mocks.json",
      "tool_batch_processor.mocks.json",
      "torque_log.mocks.json",
      "log_files.mocks.json",
      "report_reader.mocks.json",
      "shared_results.mocks.json",
      "rest_orders.mocks.json",
    ]) {
      const res = parseScenarioFile(fs.readFileSync(path.join(repoRoot, "examples", f), "utf8"));
      expect(res.ok ? [] : res.errors).toEqual([]);
    }
    expect(parseScenarioFile("{").ok).toBe(false);
    const bad = parseScenarioFile(
      JSON.stringify({
        scenarios: {
          a: {
            "Mes.scan": [{ status: 42, fault: "boom", latency_ms: -1, colour: 1 }],
            "not a key": [],
            "Tools.log": [{ events: [{ delay_ms: 1.5 }] }],
          },
        },
        extra: true,
      }),
    );
    expect(bad.ok ? [] : bad.errors).toEqual([
      "extra: is not a field that can stand here",
      'scenarios.a["Mes.scan"][0].colour: is not a field that can stand here',
      'scenarios.a["Mes.scan"][0].status: must be a status from 100 to 599',
      'scenarios.a["Mes.scan"][0].latency_ms: must be a whole number of milliseconds',
      'scenarios.a["Mes.scan"][0].fault: must be "timeout", "network" or "denied"',
      'scenarios.a["not a key"]: the name must be "Server.request", "Server.*" or "*"',
      'scenarios.a["Tools.log"][0].events[0].delay_ms: must be a whole number of milliseconds',
    ]);
    const badRecords = parseScenarioFile(JSON.stringify({ scenarios: { a: {} }, records: { checks: { serial: "A1" } } }));
    expect(badRecords.ok ? [] : badRecords.errors).toEqual([
      "records: must give each record file a list of rows",
    ]);
    expect(mocksFileName("line_7.gembarq")).toBe("line_7.mocks.json");
  });

  it("plays scripted SSE events, closes the stream, and reports activity", async () => {
    const scenarios = JSON.parse(
      fs.readFileSync(path.join(repoRoot, "examples", "tool_batch_processor.mocks.json"), "utf8"),
    ) as MockScenarioFile;
    const host = new MockHost({ scenarioFile: scenarios, schedule: (fn) => fn() });
    const activity: MockActivity[] = [];
    host.onActivity((a) => a.kind !== "call" && activity.push(a));
    const spec: SseSpec = {
      streamId: 7,
      scopeId: "station:Processor#2",
      epoch: 2,
      api: "Tools",
      endpoint: "log",
      path: "/batches/JOB-101/log",
      query: {},
      headers: {},
      auth: { kind: "none" },
    };
    const events: SseEvent[] = [];
    host.sseOpen(spec, (e) => events.push(e), new AbortController().signal);
    expect(events).toEqual([]); // never synchronous
    await Promise.resolve();
    expect(events.map((e) => e.kind)).toEqual(["open", "message", "message", "message", "message", "closed"]);
    expect(host.openStreams()).toEqual([]);
    expect(activity.filter((a) => a.kind === "sse")).toHaveLength(6);

    // An aborted request reports `aborted`, not a response.
    const ac = new AbortController();
    const slow = new MockHost({ scenarioFile: scenarios });
    slow.onActivity((a) => a.kind !== "call" && activity.push(a));
    slow.setExtraLatencyMs(10_000);
    const p = slow.httpRequest(makeSpec({ api: "Tools", endpoint: "upload" }), ac.signal);
    ac.abort();
    expect(await p).toEqual({ ok: false, error: { tag: "Network", message: "aborted" } });
    expect(activity.at(-1)).toEqual({ kind: "aborted", api: "Tools", endpoint: "upload" });
  });

  it("keeps a stream open for injected events when no rule matches", async () => {
    const host = new MockHost({ schedule: (fn) => fn() });
    const events: SseEvent[] = [];
    const ac = new AbortController();
    host.sseOpen(
      { streamId: 1, scopeId: "s", epoch: 1, api: "A", endpoint: "b", path: "/", query: {}, headers: {}, auth: { kind: "none" } },
      (e) => events.push(e),
      ac.signal,
    );
    await Promise.resolve();
    expect(host.openStreams()).toEqual([{ id: 1, scopeId: "s", label: "A.b" }]);
    expect(host.emitSse({ kind: "message", data: { x: 1 } })).toBe(1);
    expect(host.emitSse({ kind: "closed" })).toBe(1);
    expect(host.emitSse({ kind: "message", data: 2 })).toBe(0);
    expect(events.map((e) => e.kind)).toEqual(["open", "message", "closed"]);
  });
});

it("mocks folders with their files, and says what is wrong in them (A-60)", async () => {
  const signal = new AbortController().signal;
  const host = new MockHost({ scenarioFile: { scenarios: { default: {} }, folders: { logs: { "a.csv": "x,1", "line2/b.log": "ERROR" } } } });
  const list = (subfolders: boolean) => host.folderList({ scopeId: "app", epoch: 0, folder: "logs", subfolders, limit: 10 }, signal);
  expect((await list(false)).files.map((f) => f.name)).toEqual(["a.csv"]);
  const all = await list(true);
  expect(all.files.map((f) => [f.folder ?? "", f.name]).sort()).toEqual([["", "a.csv"], ["line2", "b.log"]]);
  const b = all.files.find((f) => f.name === "b.log")!;
  expect(await host.fileReadText(b.id, 100, signal)).toBe("ERROR");
  const bad = parseScenarioFile(JSON.stringify({ scenarios: { default: {} }, folders: { logs: { "a.csv": 1 } } }));
  expect(bad.ok ? [] : bad.errors).toHaveLength(1);
});

describe("a made-up REST resource (A-64)", () => {
  const file: MockScenarioFile = {
    scenarios: { normal: { "Erp.*": [{ collection: "parts" }] }, down: { "Erp.*": [{ fault: "network" }] } },
    collections: {
      parts: {
        path: "/parts",
        key: "no",
        new: { made: "$now", version: 1 },
        rows: [
          { no: "P-009", name: "Bolt", color: "red", version: 1 },
          { no: "P-008", name: "Nut", color: "blue", version: 1 },
          { no: "P-007", name: "Washer", color: "red", version: 4 },
        ],
      },
    },
  };
  const host = new MockHost({ scenarioFile: file });
  const ask = async (method: string, path: string, more: Partial<HttpRequestSpec> = {}): Promise<{ status: number; body: unknown }> => {
    const r = await host.httpRequest(makeSpec({ api: "Erp", endpoint: "any", method, path, body: { kind: "none" }, ...more }), new AbortController().signal);
    if (r.ok) return { status: r.status, body: r.body };
    return r.error.tag === "Status" ? { status: r.error.code, body: JSON.parse(r.error.body) as unknown } : { status: 0, body: r.error.tag };
  };
  const names = async (query: HttpRequestSpec["query"]): Promise<string[]> => ((await ask("GET", "/parts", { query })).body as { name: string }[]).map((r) => r.name);

  it("lists with filters, a search, sorting and pages", async () => {
    expect(await names({})).toEqual(["Bolt", "Nut", "Washer"]);
    expect(await names({ color: "red" })).toEqual(["Bolt", "Washer"]);
    expect(await names({ color: ["red", "blue"], per_page: "2", page: "2" })).toEqual(["Washer"]);
    expect(await names({ limit: "1", offset: "1" })).toEqual(["Nut"]);
    expect(await names({ q: "NU" })).toEqual(["Nut"]);
    expect(await names({ sort: "-name" })).toEqual(["Washer", "Nut", "Bolt"]);
    // A name the rows do not have filters nothing.
    expect(await names({ lang: "en" })).toHaveLength(3);
  });

  it("keeps what was added, changed and deleted", async () => {
    const made = await ask("POST", "/parts", { body: { kind: "json", value: { name: "Pin" } } });
    expect(made).toMatchObject({ status: 201, body: { no: "P-010", name: "Pin", version: 1 } });
    expect((made.body as { made: string }).made).toMatch(/^\d{4}-/);
    expect((await ask("POST", "/parts", { body: { kind: "json", value: { no: "P-010" } } })).status).toBe(409);
    expect(await ask("PATCH", "/parts/P-010", { headers: { "If-Match": "1" }, body: { kind: "json", value: { color: "gold", no: "other" } } })).toMatchObject({ status: 200, body: { no: "P-010", name: "Pin", color: "gold", version: 2 } });
    expect((await ask("PATCH", "/parts/P-010", { headers: { "if-match": '"1"' }, body: { kind: "json", value: {} } })).status).toBe(412);
    expect(await ask("DELETE", "/parts/P-010")).toEqual({ status: 204, body: null });
    expect(await ask("GET", "/parts/P-010")).toEqual({ status: 404, body: { message: "There is no P-010" } });
    expect((await ask("PUT", "/parts")).status).toBe(405);
    expect((await ask("GET", "/orders")).status).toBe(404);
  });

  it("keeps its rows when another part of the file changes, and starts again when its own does", async () => {
    await ask("DELETE", "/parts/P-009");
    host.loadScenarioFile({ ...file, config: { a: 1 } }, "normal");
    expect(await names({})).toEqual(["Nut", "Washer"]);
    host.setScenario("down");
    expect((await ask("GET", "/parts")).body).toBe("Network");
    host.loadScenarioFile({ ...file, collections: { parts: { path: "/parts", rows: [] } } }, "normal");
    expect(await names({})).toEqual([]);
  });

  it("explains a mistake in the file", () => {
    const errors = (json: object): readonly string[] => {
      const r = parseScenarioFile(JSON.stringify(json));
      return r.ok ? [] : r.errors;
    };
    expect(errors(file)).toEqual([]);
    expect(errors({ scenarios: { a: { "Erp.*": [{ collection: "tools" }] } }, collections: { parts: { path: "parts", rows: [1], colour: 1 } } })).toEqual([
      'scenarios.a["Erp.*"][0].collection: there is no collection “tools”',
      "collections.parts.colour: is not a field that can stand here",
      "collections.parts.path: must start with /",
      "collections.parts.rows: must be a list of records",
    ]);
  });
});

describe("a made-up server without surprises (A-73)", () => {
  const json = (value: unknown): HttpRequestSpec["body"] => ({ kind: "json", value });
  const asking = (host: MockHost) => async (method: string, path: string, more: Partial<HttpRequestSpec> = {}) => {
    const r = await host.httpRequest(makeSpec({ api: "Erp", endpoint: "any", method, path, body: { kind: "none" }, ...more }), new AbortController().signal);
    return r.ok ? r.body : r.error.tag === "Status" ? r.error.code : r.error.tag;
  };
  const serving = (rows: readonly Record<string, unknown>[], more: object = {}): MockScenarioFile => ({ scenarios: { a: { "Erp.*": [{ collection: "orders" }] } }, collections: { orders: { path: "/orders", rows, ...more } } });
  const ids = (body: unknown): unknown[] => (body as { id: unknown }[]).map((r) => r.id);

  it("never gives a new row the number of a deleted one, and keeps numbers numbers", async () => {
    const ask = asking(new MockHost({ scenarioFile: serving([{ id: 8 }, { id: 9 }]) }));
    await ask("DELETE", "/orders/9");
    await ask("DELETE", "/orders/8");
    expect(await ask("POST", "/orders", { body: json({ id: null }) })).toEqual({ id: 10 });
    const empty = serving([]);
    expect(await asking(new MockHost({ scenarioFile: empty }))("POST", "/orders", { body: json({}) })).toEqual({ id: "1" });
    expect(await asking(new MockHost({ scenarioFile: empty, numbered: () => true }))("POST", "/orders", { body: json({}) })).toEqual({ id: 1 });
  });

  it("answers odd calls instead of breaking", async () => {
    const ask = asking(new MockHost({ scenarioFile: serving([{ id: "50%", n: 10 }, { id: "b", n: 9 }, { id: "c", n: "10a" }]) }));
    expect(await ask("POST", "/orders", { body: json(null) })).toBe(400);
    expect(await ask("PUT", "/orders/b", { body: json([1]) })).toBe(400);
    expect(await ask("GET", "/orders/50%")).toMatchObject({ n: 10 });
    expect(ids(await ask("GET", "/orders", { query: { id: "", page: "x", limit: "-1" } }))).toHaveLength(3);
    expect(ids(await ask("GET", "/orders", { query: { sort: "n:desc" } }))).toEqual(["c", "50%", "b"]);
    expect(ids(await ask("GET", "/orders", { query: { sort: "n", order: "desc" } }))).toEqual(["c", "50%", "b"]);
    expect(ids(await ask("GET", "/orders", { query: { sort: "n" } }))).toEqual(["b", "50%", "c"]);
    expect(ids(await ask("GET", "/orders", { query: { q: "9" } }))).toEqual(["b"]);
    expect(ids(await ask("GET", "/orders", { query: { offset: "2" } }))).toEqual(["c"]);
  });

  it("keeps the rows of one collection when another is edited, and takes changes back when asked", async () => {
    const file = serving([{ id: "a" }]);
    const host = new MockHost({ scenarioFile: file });
    const seen: string[] = [];
    host.onActivity((a) => a.kind === "rows" && seen.push(a.collection));
    const ask = asking(host);
    await ask("POST", "/orders", { body: json({ id: "b" }) });
    host.loadScenarioFile({ ...file, collections: { ...file.collections, parts: { path: "/parts" } } }, "a");
    expect(ids(host.collectionRows()["orders"])).toEqual(["b", "a"]);
    expect(host.collectionRows()["parts"]).toEqual([]);
    host.resetCollection("orders");
    expect(ids(host.collectionRows()["orders"])).toEqual(["a"]);
    expect(seen).toEqual(["orders", "orders"]);
  });

  it("goes on counting the answers of a case while other requests are edited", async () => {
    const rules = { "Erp.any": [{ status: 503, times: 2 }, { body: "ok" }] };
    const host = new MockHost({ scenarioFile: { scenarios: { a: rules } } });
    const ask = asking(host);
    expect(await ask("POST", "/x")).toBe(503);
    host.loadScenarioFile({ scenarios: { a: { ...structuredClone(rules), "Erp.other": [{}] } } }, "a");
    expect(await ask("POST", "/x")).toBe(503);
    expect(await ask("POST", "/x")).toBe("ok");
  });

  it("makes up an answer for a request that this scenario leaves out", async () => {
    const scenarioFile: MockScenarioFile = { scenarios: { a: {}, b: { "Erp.any": [{ match: { "headers.x-line": "L1" }, body: 1 }] } } };
    const host = new MockHost({ scenarioFile, sample: () => ({ body: "made up" }) });
    const ask = asking(host);
    expect(await ask("GET", "/x")).toBe("made up");
    host.setScenario("b");
    expect(await ask("GET", "/x", { headers: { "X-Line": "L1" } })).toBe(1);
    const calls: MockActivity[] = [];
    host.onActivity((a) => a.kind === "call" && calls.push(a));
    expect(await ask("GET", "/x")).toBe("Network");
    expect(calls[0]).toMatchObject({ noCase: true, sample: false });
    expect(() => host.setScenario("toString")).toThrow();
  });

  it("keeps the answer for the next call until a call gets through", async () => {
    const host = new MockHost({ scenarioFile: { scenarios: { a: { "*": [{ body: "usual" }] } } }, schedule: (fn) => fn() });
    const ask = asking(host);
    host.setNetwork(NETWORKS.offline);
    host.forceNextResponse("Erp.any", { status: 409 });
    expect(await ask("POST", "/x")).toBe("Network");
    host.setNetwork(NETWORKS.instant);
    expect(await ask("POST", "/x")).toBe(409);
    expect(await ask("POST", "/x")).toBe("usual");
  });

  it("answers as a request is switched, until it is put back (A-74)", async () => {
    const host = new MockHost({ scenarioFile: { scenarios: { a: { "Erp.any": [{ body: "once", times: 1 }, { body: "usual" }] } } }, schedule: (fn) => fn() });
    const ask = asking(host);
    const calls: MockActivity[] = [];
    host.onActivity((a) => a.kind === "call" && calls.push(a));
    host.setSwitches({ "Erp.any": { status: 404 } });
    expect(await ask("GET", "/x")).toBe(404);
    expect(calls[0]).toMatchObject({ switched: true });
    expect(calls[0]).not.toHaveProperty("rule");
    // What is meant for the next call still goes first, and another file or scenario leaves the switch on.
    host.forceNextResponse("Erp.any", { status: 409 });
    expect(await ask("GET", "/x")).toBe(409);
    host.loadScenarioFile({ scenarios: { a: { "Erp.any": [{ body: "once", times: 1 }, { body: "usual" }] } } });
    expect(await ask("GET", "/x")).toBe(404);
    // No case was used up meanwhile.
    host.setSwitches({});
    expect(await ask("GET", "/x")).toBe("once");
    expect(await ask("GET", "/x")).toBe("usual");
  });

  it("does not ask a test server while a request is switched (A-74)", async () => {
    let asked = 0;
    const host = new MockHost({ schedule: (fn) => fn(), live: () => { asked++; return Promise.resolve({ ok: true, status: 200, headers: {}, body: "real" }); } });
    const ask = asking(host);
    host.setSwitches({ "Erp.any": { fault: "network" } });
    expect(await ask("GET", "/x")).toBe("Network");
    expect(asked).toBe(0);
    host.setSwitches({});
    expect(await ask("GET", "/x")).toBe("real");
  });

  it("breaks an open stream off when its server is switched off, once (A-74)", async () => {
    const host = new MockHost({ scenarioFile: { scenarios: { a: { "Erp.*": [{ status: 200 }] } } }, schedule: (fn) => fn() });
    const got: string[] = [];
    host.sseOpen({ streamId: 1, scopeId: "app", epoch: 1, api: "Erp", endpoint: "log", path: "/log", query: {}, headers: {}, auth: { kind: "none" } } as unknown as SseSpec, (ev) => got.push(ev.kind === "error" ? ev.error.tag : ev.kind), new AbortController().signal);
    await Promise.resolve();
    host.setSwitches({ "Erp.other": { fault: "network" } });
    expect(got).toEqual(["open"]);
    host.setSwitches({ "Erp.log": { fault: "network" } });
    host.setSwitches({ "Erp.log": { fault: "network" }, "Erp.other": { fault: "network" } });
    expect(got).toEqual(["open", "Network", "closed"]);
  });

  it("refuses a stream that is not signed in, and leaves one without messages open", async () => {
    const heard = async (rule: object): Promise<string[]> => {
      const host = new MockHost({ scenarioFile: { scenarios: { a: { "Erp.*": [rule] } } }, schedule: (fn) => fn() });
      const got: string[] = [];
      host.sseOpen({ streamId: 1, scopeId: "app", epoch: 1, api: "Erp", endpoint: "log", path: "/log", query: {}, headers: {}, auth: { kind: "none" } } as unknown as SseSpec, (ev) => got.push(ev.kind === "error" ? ev.error.tag : ev.kind), new AbortController().signal);
      await Promise.resolve();
      return got;
    };
    expect(await heard({ status: 401 })).toEqual(["Status", "closed"]);
    expect(await heard({ status: 200 })).toEqual(["open"]);
    expect(await heard({ events: [] })).toEqual(["open", "closed"]);
  });

  it("starts record files and folders again only when their own part is edited", async () => {
    const file: MockScenarioFile = { scenarios: { a: {} }, records: { log: [{ n: 1 }] }, folders: { x: { "a.txt": "1" }, y: { "b.txt": "1" } } };
    const host = new MockHost({ scenarioFile: file });
    host.records.seed("log", [{ n: 1 }, { n: 2 }]);
    host.folders.save("x", "new.txt", "mine", 0);
    host.loadScenarioFile({ ...file, folders: { ...file.folders, y: { "b.txt": "2" } } }, "a");
    expect(host.records.rows("log")).toHaveLength(2);
    expect(host.folders.list({ folder: "x", pattern: "*" } as never).files.map((f) => f.name)).toContain("new.txt");
    host.loadScenarioFile({ ...file, records: { log: [{ n: 7 }] } }, "a");
    expect(host.records.rows("log")).toEqual([{ n: 7 }]);
  });
});

describe("mistakes in JSON, in plain words (A-73)", () => {
  const at = (text: string): string | null => {
    const p = jsonProblem(text);
    return p && `${p.line}:${p.column} ${p.text}`;
  };

  it("says what is wrong and where", () => {
    expect(at('{\n  "a": 1\n  "b": 2\n}')).toBe("2:9 A comma is missing here");
    expect(at('{ "a": [1, 2,] }')).toBe("1:13 There is a comma too many before the end");
    expect(at("{ a: 1 }")).toBe('1:3 A name in double quotes "…" is missing here');
    expect(at("{ 'a': 1 }")).toBe('1:3 Texts stand in double quotes "…"');
    expect(at('{ "a": open }')).toBe("1:8 “open” needs double quotes around it");
    expect(at('{ "a": 007 }')).toBe("1:8 A number has no zeros in front");
    expect(at('{ "a": "x }')).toBe('1:8 The text has no closing quote "');
    expect(at('{\n "a": {\n "b": 1')).toBe("2:7 This { is never closed with }");
    expect(at('{ "a": 1, "a": 2 }')).toBe("1:11 The name “a” is here twice; only the last one would count");
    expect(at("{} // hi")).toBe("1:4 JSON has no comments: take this out");
    expect(at("{} 1")).toBe("1:4 There is something after the end");
    expect(at("")).toBe("1:1 A value is missing at the end");
  });

  it("finds a place in the text", () => {
    const text = '{ "a": { "b": [ { "x\\"": 1, "s": "}" }, { "s": [2], "t": -1.5e3, "u": 7 } ] } }';
    const from = (...at: (string | number)[]): string => text.slice(jsonPlace(text, at)).slice(0, 6);
    expect(from("a", "b")).toBe('"b": [');
    expect(from("a", "b", 1)).toBe('{ "s":');
    expect(from("a", "b", 1, "s")).toBe('"s": [');
    expect(from("a", "b", 1, "u")).toBe('"u": 7');
    expect(from("a", "b", 0, "s")).toBe('"s": "');
    // As far as it goes.
    expect(from("a", "c", 1)).toBe('"a": {');
    expect(from("a", "b", 9)).toBe('"b": [');
  });

  it("finds a mistake exactly where JSON.parse does", () => {
    const good = JSON.stringify({ a: [1, -2.5e3, true, null, "x\"\\\n\u00e9"], b: { c: {}, d: [] } }, null, 1);
    expect(jsonProblem(good)).toBeNull();
    let seed = 7;
    const next = (n: number): number => (seed = (seed * 48_271) % 2_147_483_647) % n;
    for (let n = 0; n < 4000; n++) {
      const i = next(good.length);
      const text = next(2) ? good.slice(0, i) + good.slice(i + 1 + next(3)) : good.slice(0, i) + '{}[],:"\\0a1- \n'[next(16)] + good.slice(i);
      let ok = true;
      try {
        JSON.parse(text);
      } catch {
        ok = false;
      }
      const p = jsonProblem(text);
      if ((p === null) !== ok && !p?.text.includes("twice")) expect.fail(`${JSON.stringify(text)}: ${ok ? "good" : "bad"} for JSON.parse, ${p?.text ?? "good"} here`);
    }
  });
});
