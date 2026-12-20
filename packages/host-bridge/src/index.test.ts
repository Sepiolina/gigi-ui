import { describe, expect, it } from "vitest";
import { createHostBridgeInfo, FakeHost } from "./index.js";

describe("@gembarq/host-bridge", () => {
  it("creates host bridge metadata linked to IR version", () => {
    expect(createHostBridgeInfo("fake")).toEqual({ kind: "fake", irVersion: 1 });
  });

  it("FakeHost cancels pending HTTP and SSE resources on scopeClose", () => {
    const host = new FakeHost();
    host.scopeOpen("app");
    host.scopeOpen("station:ShopFloor#1", "app");

    const ac = new AbortController();
    void host.httpRequest(
      {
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
        body: { kind: "json", value: { serial: "SN-1" } },
        responseKind: "json",
        timeoutMs: 5000,
        idempotent: false,
        auth: { kind: "none" },
      },
      ac.signal,
    );

    const sse = host.sseOpen(
      {
        streamId: 1,
        scopeId: "station:ShopFloor#1",
        epoch: 1,
        api: "Tools",
        endpoint: "log",
        path: "/batches/1/log",
        query: {},
        headers: {},
        auth: { kind: "none" },
      },
      () => {},
      ac.signal,
    );

    expect(host.getHttpRequest(1)?.cancelled).toBe(false);
    expect(host.activeSseCount).toBe(1);

    host.scopeClose("station:ShopFloor#1");
    expect(host.getHttpRequest(1)?.cancelled).toBe(true);
    expect(host.activeSseCount).toBe(0);
    expect(host.closedScopes.has("station:ShopFloor#1")).toBe(true);
    sse.close();
  });
});
