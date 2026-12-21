import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { HttpRequestSpec } from "@gembarq/host-bridge";
import { describe, expect, it } from "vitest";
import type { SseEvent, SseSpec } from "@gembarq/host-bridge";
import {
  createMockSimInfo,
  mocksFileName,
  MockHost,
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
    expect(dupRes.ok && dupRes.status).toBe(409);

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
      'unknown top-level field "extra"',
      'scenarios.a["Mes.scan"][0]: unknown field "colour"',
      'scenarios.a["Mes.scan"][0].status: must be an HTTP status (100–599)',
      'scenarios.a["Mes.scan"][0].latency_ms: must be a whole number of milliseconds',
      'scenarios.a["Mes.scan"][0].fault: must be "timeout", "network" or "denied"',
      'scenarios.a["not a key"]: key must be "Api.endpoint", "Api.*" or "*"',
      'scenarios.a["Tools.log"][0].events[0].delay_ms: must be a whole number of milliseconds',
    ]);
    const badRecords = parseScenarioFile(JSON.stringify({ scenarios: { a: {} }, records: { checks: { serial: "A1" } } }));
    expect(badRecords.ok ? [] : badRecords.errors).toEqual([
      '"records" must map record file names to lists of rows',
    ]);
    expect(mocksFileName("line_7.gembarq")).toBe("line_7.mocks.json");
  });

  it("plays scripted SSE events, closes the stream, and reports activity", async () => {
    const scenarios = JSON.parse(
      fs.readFileSync(path.join(repoRoot, "examples", "tool_batch_processor.mocks.json"), "utf8"),
    ) as MockScenarioFile;
    const host = new MockHost({ scenarioFile: scenarios, schedule: (fn) => fn() });
    const activity: MockActivity[] = [];
    host.onActivity((a) => activity.push(a));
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
    slow.onActivity((a) => activity.push(a));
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
