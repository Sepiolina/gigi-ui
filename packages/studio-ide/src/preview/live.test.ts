import type { HttpRequestSpec, HttpResponse } from "@gembarq/host-bridge";
import type { IrApp } from "@gembarq/ir-types";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { LocalEngineClient } from "../engine/client.js";
import { loadWasm, wasmAvailable } from "../test-utils.js";
import { PreviewClient, servePreview, type FrameWindow, type PostTarget } from "./frame.js";
import { PreviewSession, routeLive, type LiveMode, type LiveSend, type PreviewStatus } from "./session.js";

// Amendment A-52: Live mode sends only what the author allowed, and nothing by default.

const SOURCE = `app "Probe" version "0.1.0" start Main

type Item = { serial: String }

api Erp {
  base_url = "http://erp.local"
  auth = profile("erp")
  GET item(serial: String) "/items/{serial}" -> Item
  POST scan(req: Item) "/scans" -> Item
}

api Other {
  base_url = "http://other.local"
  GET item() "/item" -> Item
}

station Main {
  local { msg: String = "" }
  layout {
    Button#get(text: "Get")
    Button#post(text: "Post")
    Button#other(text: "Other")
  }
  events {
    on get.click {
      match await Erp.item("A1") {
        Ok(i) => set local.msg = i.serial
        Err(e) => set local.msg = e.message
      }
    }
    on post.click {
      match await Erp.scan({ serial: "A1" }) {
        Ok(i) => set local.msg = i.serial
        Err(e) => set local.msg = e.message
      }
    }
    on other.click {
      match await Other.item() {
        Ok(i) => set local.msg = i.serial
        Err(e) => set local.msg = e.message
      }
    }
  }
}
`;

let ir: IrApp;
beforeAll(async () => {
  if (!wasmAvailable) return;
  const c = new LocalEngineClient(loadWasm());
  const snap = await c.open("file:///p.gembarq", SOURCE);
  expect(snap.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  ir = (JSON.parse((await c.build("file:///p.gembarq", "p.gembarq"))!) as { ir: IrApp }).ir;
});

const real: HttpResponse = { ok: true, status: 200, headers: {}, body: { serial: "REAL" } };
const mocks = { scenarios: { happy_path: {} } };
const reads: LiveMode = { apis: ["Erp"], changes: false };

function start(sendLive: LiveSend, live?: LiveMode): PreviewSession {
  const s = new PreviewSession({ ir, mocks, ...(live ? { live } : {}) }, { sendLive });
  s.start();
  return s;
}
async function press(s: PreviewSession, w: string): Promise<unknown> {
  s.runtime.emitWidgetEvent(w, "click");
  await vi.waitFor(() => expect(s.status().busy).toBe(false));
  await new Promise((r) => setTimeout(r, 5));
  return s.runtime.getLocal("msg");
}

describe.runIf(wasmAvailable)("Live mode (A-52)", () => {
  it("sends nothing until it is turned on", async () => {
    const send = vi.fn(async () => real);
    const s = start(send);
    expect(await press(s, "get")).toBe("serial 1");
    expect(send).not.toHaveBeenCalled();
    expect(s.status().live).toBeNull();
    s.dispose();
  });

  it("sends reads of connections with a test server, and simulates the rest", async () => {
    const send = vi.fn(async (_s: HttpRequestSpec, _signal: AbortSignal) => real);
    const s = start(send, reads);
    expect(await press(s, "get")).toBe("REAL");
    expect(await press(s, "post")).toBe("serial 1");
    expect(await press(s, "other")).toBe("serial 1");
    expect(send.mock.calls.map(([x]) => `${x.method} ${x.path}`)).toEqual(["GET /items/A1"]);
    expect(s.calls().map((c) => [c.name, c.live, c.notSent])).toEqual([["Erp.item", true, undefined], ["Erp.scan", undefined, "changes"], ["Other.item", undefined, "server"]]);
    expect(s.calls()[0]!.recorded).toEqual({ key: "Erp.item", method: "GET", path: "/items/A1", query: {}, body: null, rule: { status: 200, body: { serial: "REAL" } } });
    expect(s.calls()[1]!.recorded).toBeUndefined();
    s.dispose();
  });

  it("sends changes when asked to, and stops when turned off", async () => {
    const send = vi.fn(async () => real);
    const s = start(send);
    await s.run({ kind: "live", mode: { apis: ["Erp"], changes: true } });
    expect(await press(s, "post")).toBe("REAL");
    await s.run({ kind: "live", mode: null });
    expect(await press(s, "post")).toBe("serial 1");
    expect(send).toHaveBeenCalledTimes(1);
    s.dispose();
  });
});

describe("where a call goes in Live mode (A-52)", () => {
  it("never sends files", () => {
    const spec = { api: "Erp", method: "GET", responseKind: "file", body: { kind: "none" } } as unknown as HttpRequestSpec;
    const all: LiveMode = { apis: ["Erp"], changes: true };
    expect(routeLive(all, spec)).toBe("files");
    expect(routeLive(all, { ...spec, method: "POST", responseKind: "json", body: { kind: "multipart", parts: [{ kind: "file", name: "f", fileId: "1" }] } })).toBe("files");
    expect(routeLive(all, { ...spec, method: "PATCH", responseKind: "json" })).toBe("send");
    expect(routeLive({ ...all, changes: false }, { ...spec, method: "PATCH", responseKind: "json" })).toBe("changes");
  });
});

describe.runIf(wasmAvailable)("Live mode over the frame channel", () => {
  function pair() {
    type L = (ev: MessageEvent) => void;
    const make = () => {
      const ls = new Set<L>();
      const w: FrameWindow & PostTarget & { ls: Set<L> } = { ls, addEventListener: (_t, fn) => ls.add(fn), removeEventListener: (_t, fn) => ls.delete(fn), postMessage: () => {} };
      return w;
    };
    const studio = make();
    const frame = make();
    studio.postMessage = (data) => queueMicrotask(() => studio.ls.forEach((l) => l({ data: structuredClone(data), source: frame } as unknown as MessageEvent)));
    frame.postMessage = (data) => queueMicrotask(() => frame.ls.forEach((l) => l({ data: structuredClone(data), source: studio } as unknown as MessageEvent)));
    return { studio, frame };
  }

  async function run(onLive?: (spec: HttpRequestSpec, signal: AbortSignal) => Promise<HttpResponse>) {
    const { studio, frame } = pair();
    let status: PreviewStatus | null = null;
    let session: PreviewSession | null = null;
    const client = new PreviewClient(studio, () => frame, { onStatus: (s) => (status = s), ...(onLive ? { onLive } : {}) });
    client.load({ ir, mocks, live: reads });
    const stop = servePreview({ self: frame, parent: studio, mount: (s) => ((session = s), () => {}) });
    await vi.waitFor(() => expect(status).not.toBeNull());
    return { client, session: session! as PreviewSession, end: () => (stop(), client.dispose()) };
  }

  it("asks Studio and passes the answer on", async () => {
    const seen: string[] = [];
    const t = await run(async (spec) => (seen.push(spec.path), real));
    t.session.runtime.emitWidgetEvent("get", "click");
    await vi.waitFor(() => expect(t.session.runtime.getLocal("msg")).toBe("REAL"));
    expect(seen).toEqual(["/items/A1"]);
    t.end();
  });

  it("is refused when Studio has no test servers", async () => {
    const t = await run();
    t.session.runtime.emitWidgetEvent("get", "click");
    await vi.waitFor(() => expect(t.session.calls()[0]?.status).toBe("denied"));
    t.end();
  });

  it("stops the request when the app stops", async () => {
    let signal: AbortSignal | null = null;
    const t = await run((_spec, s) => ((signal = s), new Promise(() => {})));
    t.session.runtime.emitWidgetEvent("get", "click");
    await vi.waitFor(() => expect(signal).not.toBeNull());
    t.client.stop();
    expect(signal!.aborted).toBe(true);
    t.end();
  });
});
