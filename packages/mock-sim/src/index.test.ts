import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { HttpRequestSpec } from "@gigiui/host-bridge";
import { describe, expect, it } from "vitest";
import { createMockSimInfo, MockHost, type MockScenarioFile } from "./index.js";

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

describe("@gigiui/mock-sim", () => {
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
});
