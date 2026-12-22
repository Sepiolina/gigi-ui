import type { IrApp } from "@gembarq/ir-types";
import type { ViewModel } from "@gembarq/ir-types/edit";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalEngineClient } from "../engine/client.js";
import { ranSteps } from "../model/ran.js";
import { loadWasm, wasmAvailable } from "../test-utils.js";
import { callDetail } from "./call-detail.js";
import { PreviewSession } from "./session.js";

// Amendment A-50: Preview tells which steps ran, and what a call sent and got back.

const SOURCE = `app "ตัวอย่าง" version "0.1.0" start Main

/// ปุ่มทดสอบ
config {
  url: String
}

type Item = { serial: String, qty: Int }

api Erp {
  base_url = config.url
  auth = profile("erp")

  POST scan(req: Item) "/scans" -> Item
}

station Main {
  title = "หน้าหลัก"

  local {
    msg: String = "พร้อม"
    n: Int = 0
  }

  layout {
    Heading(text: local.msg)
    Button#post(text: "ส่ง")
  }

  events {
    /// Sends one item.
    on post.click {
      set local.n += 1
      when local.n > 1 {
        set local.msg = "อีกครั้ง"
      } else {
        set local.msg = "ครั้งแรก"
      }
      match await Erp.scan({ serial: "ก-1", qty: local.n }) {
        Ok(i) => set local.msg = i.serial
        Err(Timeout) => stop
        Err(_) => {
          for x in [1, 2] {
            set local.n += x
          }
        }
      }
    }
    on station.exit {
      set local.n = 0
    }
  }
}
`;

describe.runIf(wasmAvailable)("steps and calls of a run", () => {
  let ir: IrApp;
  let view: ViewModel;
  beforeEach(async () => {
    vi.useFakeTimers();
    const c = new LocalEngineClient(loadWasm());
    const snap = await c.open("file:///probe.gembarq", SOURCE);
    expect(snap.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    view = snap.view;
    ir = (JSON.parse((await c.build("file:///probe.gembarq", "probe.gembarq"))!) as { ir: IrApp }).ir;
  });
  afterEach(() => vi.useRealTimers());

  const E = "station:Main/events/0";
  const nodes = (s: PreviewSession): string[] => [...ranSteps(view, SOURCE, s.eventRuns().runs).nodes].map((p) => p.replace(`${E}/`, "")).sort();

  it("marks what the last run did, also in Thai text", async () => {
    const s = new PreviewSession({ ir, mocks: { scenarios: { ok: { "Erp.scan": [{ status: 200, body: { serial: "ก-1", qty: 1 } }] }, bad: { "Erp.scan": [{ status: 500, body: "no" }] } } } });
    s.start();
    expect(ranSteps(view, SOURCE, s.eventRuns().runs).events.size).toBe(0);
    expect(s.run({ kind: "run_event", scope: "Main", index: 0, binders: [] })).toBeNull();
    // Waiting for the answer: the question ran, no answer yet.
    expect(nodes(s)).toEqual(["body/0", "body/1", "body/1/branch/1", "body/1/branch/1/body/0", "body/2"]);
    await vi.runAllTimersAsync();
    expect(nodes(s)).toEqual(["body/0", "body/1", "body/1/branch/1", "body/1/branch/1/body/0", "body/2", "body/2/arm/0", "body/2/arm/0/body/0"]);

    // The next run starts clean and takes the other ways.
    s.run({ kind: "scenario", name: "bad" });
    s.run({ kind: "run_event", scope: "Main", index: 0, binders: [] });
    await vi.runAllTimersAsync();
    expect(nodes(s)).toEqual(["body/0", "body/1", "body/1/branch/0", "body/1/branch/0/body/0", "body/2", "body/2/arm/2", "body/2/arm/2/body/0", "body/2/arm/2/body/0/body/0"]);
    expect(ranSteps(view, SOURCE, s.eventRuns().runs).events.get(E)).toBe(2);

    // An edit starts over.
    s.apply({ ir, mocks: { scenarios: { ok: {} } } });
    expect(s.eventRuns().runs.length).toBe(0);
    s.dispose();
  });

  it("keeps what a call sent and got back out of the log", async () => {
    const s = new PreviewSession({ ir, mocks: { scenarios: { ok: { "Erp.scan": [{ status: 200, body: { serial: "ก-1", qty: 1 } }] } } } });
    s.start();
    s.run({ kind: "run_event", scope: "Main", index: 0, binders: [] });
    await vi.runAllTimersAsync();
    const call = s.calls()[0]!;
    expect(call).toMatchObject({ name: "Erp.scan", method: "POST", path: "/scans", signIn: "erp", status: 200, tries: 1, sample: false });
    expect(JSON.parse(call.sent!)).toEqual({ serial: "ก-1", qty: 1 });
    const line = s.log().find((r) => r.category === "api")!;
    expect(line.call).toBe(call.id);
    expect(JSON.stringify(s.log())).not.toContain("ก-1");
    // After an edit request numbers start again, but calls keep their own.
    s.apply({ ir, mocks: { scenarios: { ok: {} } } });
    s.run({ kind: "run_event", scope: "Main", index: 0, binders: [] });
    await vi.runAllTimersAsync();
    expect(s.log().filter((r) => r.category === "api").at(-1)!.call).toBe(2);
    expect(s.calls()[1]!.sample).toBe(true);
    s.dispose();
  });
});

it("hides keys and shortens long answers", () => {
  const spec = {
    reqId: 1, scopeId: "s", epoch: 0, runId: 0, api: "A", endpoint: "b", method: "GET", path: "/x", query: { q: "a b" }, headers: { "X-Api-Key": "123", Accept: "text" },
    body: { kind: "none" as const }, responseKind: "json" as const, timeoutMs: 0, idempotent: true, auth: { kind: "bearer" as const, token: "secret-1" },
  };
  const d = callDetail(1, spec, { ok: true, status: 200, headers: {}, body: "x".repeat(30_000) }, 1, false);
  expect(d.path).toBe("/x?q=a%20b");
  expect(d.headers).toEqual([["X-Api-Key", "(hidden)"], ["Accept", "text"]]);
  expect(JSON.stringify(d)).not.toMatch(/123|secret-1/);
  expect(d.answer!.length).toBeLessThan(20_100);
  expect(callDetail(1, spec, { ok: false, error: { tag: "Timeout" } }, 3, false)).toMatchObject({ status: "timeout", answer: null, tries: 3 });
});
