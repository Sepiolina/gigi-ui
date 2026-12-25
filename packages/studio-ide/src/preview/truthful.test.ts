import type { IrApp } from "@gembarq/ir-types";
import type { ViewModel } from "@gembarq/ir-types/edit";
import type { MockScenarioFile } from "@gembarq/mock-sim";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { LocalEngineClient } from "../engine/client.js";
import { logTarget, logText } from "../model/trace-link.js";
import { loadWasm, wasmAvailable } from "../test-utils.js";
import { starterScenarios } from "./sample-mocks.js";
import { PreviewSession } from "./session.js";

// Amendment A-48: Preview answers like a client PC would, and the log says why nothing happened.

const SOURCE = `app "Probe" version "0.1.0" start Main {
  lang = 1
}

config {
  url: String
}

type Item = {
  serial: String,
  qty: Int,
}

api Erp {
  base_url = config.url
  timeout = 1s
  retry = { max: 2, backoff: 100ms }

  GET item(serial: String) "/items/{serial}" -> Item
  POST scan(req: Item) "/scans" -> Item
}

station Main {
  title = "Main"

  local {
    msg: String = "ready"
    phase: Int = 0
    done: String = ""
  }

  behaviors {
    KeyInput scanner { wedge: { suffix: Key.Enter } }
    Timer beat { every: 1s }
  }

  layout {
    Heading(text: local.msg)
    Button#get(text: "Get")
    Button#post(text: "Post")
  }

  events {
    on get.click {
      match await Erp.item("A1") {
        Ok(i) => set local.msg = "{i.serial}/{i.qty}"
        Err(e) => set local.msg = e.message
      }
    }

    on post.click {
      match await Erp.scan({ serial: "A1", qty: 1 }) {
        Ok(i) => set local.msg = "{i.serial}/{i.qty}"
        Err(e) => set local.msg = e.message
      }
    }

    on scanner.scan(code) when local.phase == 7 {
      set local.done = "never"
    }

    on scanner.scan(code) queue(5) when code != "", local.phase == 0 {
      wait 300ms
      set local.done = "{local.done}{code} "
      when code == "LAST" {
        set local.phase = 1
      }
    }

    on beat.tick when local.phase == 7 {
      set local.msg = "never"
    }
  }
}
`;

let app: { ir: IrApp; view: ViewModel };

async function compile(): Promise<{ ir: IrApp; view: ViewModel }> {
  const client = new LocalEngineClient(loadWasm());
  const snap = await client.open("file:///probe.gembarq", SOURCE);
  expect(snap.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const built = JSON.parse((await client.build("file:///probe.gembarq", "probe.gembarq"))!) as { ir: IrApp };
  return { ir: built.ir, view: snap.view };
}

function start(mocks: MockScenarioFile): PreviewSession {
  const s = new PreviewSession({ ir: app.ir, mocks });
  s.start();
  return s;
}

const click = (s: PreviewSession, w: string) => s.runtime.emitWidgetEvent(w, "click");
const lines = (s: PreviewSession, category: string) =>
  s.log().filter((r) => r.category === category && r.level !== "debug").map((r) => `${r.level} ${logText(app.view, r)}`);

describe.runIf(wasmAvailable)("a truthful Preview (A-48)", () => {
  beforeEach(async () => {
    app = await compile();
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it("answers a new app's calls with made-up data, with or without a scenario file", async () => {
    const starter = starterScenarios(app.ir);
    expect(starter.scenarios["happy_path"]!["Erp.item"]).toEqual([{ status: 200, body: { serial: "serial 1", qty: 1 } }]);
    // New project writes a file with an empty scenario; the endpoints come later.
    for (const mocks of [starter, { scenarios: { happy_path: {} } }]) {
      const s = start(mocks);
      click(s, "get");
      await vi.advanceTimersByTimeAsync(0);
      expect(s.runtime.getLocal("msg")).toBe("serial 1/1");
      s.dispose();
    }
  });

  it("does not make up an answer once the scenario has cases for the endpoint", async () => {
    const s = start({ scenarios: { a: { "Erp.item": [{ match: { "path": "/items/ZZ" }, body: { serial: "Z", qty: 9 } }] }, b: {} } });
    click(s, "get");
    await vi.advanceTimersByTimeAsync(0);
    expect(s.runtime.getLocal("msg")).toBe("No connection to the server");
    expect(lines(s, "api")).toEqual(["warn Erp.item failed: No case of Erp.item fits this call in the scenario “a”"]);
    expect(s.calls()[0]).toMatchObject({ noCase: true });
    // Another scenario without any gets made-up answers, as the forms say.
    s.run({ kind: "scenario", name: "b" });
    click(s, "get");
    await vi.advanceTimersByTimeAsync(0);
    expect(s.runtime.getLocal("msg")).toBe("serial 1/1");
    s.dispose();
  });

  it("logs an answer that does not fit its type as a problem, without the value", async () => {
    const s = start({ scenarios: { a: { "Erp.item": [{ body: { serial: "A1", qty: "secret" } }] } } });
    click(s, "get");
    await vi.advanceTimersByTimeAsync(0);
    expect(s.runtime.getLocal("msg")).toBe("The server's answer could not be read");
    expect(lines(s, "api")).toEqual(["warn Erp.item answered 200, but the answer does not fit its type: $.qty: expected 53-bit safe Int"]);
    s.dispose();
  });

  it("keeps the endpoint's timeout and retries what is safe to repeat", async () => {
    const slow = { status: 200, latency_ms: 3000, body: { serial: "A1", qty: 7 } };
    const s = start({ scenarios: { a: { "Erp.item": [slow], "Erp.scan": [slow] } } });
    // POST: one try, given up after 1 s.
    click(s, "post");
    await vi.advanceTimersByTimeAsync(999);
    expect(s.runtime.getLocal("msg")).toBe("ready");
    await vi.advanceTimersByTimeAsync(1);
    expect(s.runtime.getLocal("msg")).toBe("The server took too long to answer");
    // GET: three tries of 1 s with 100 ms and 200 ms between them.
    s.runtime.writeTwoWayBind({ scope: "local", slot: 0, fields: [] }, "asking");
    click(s, "get");
    await vi.advanceTimersByTimeAsync(3299);
    expect(s.runtime.getLocal("msg")).toBe("asking");
    await vi.advanceTimersByTimeAsync(1);
    expect(s.runtime.getLocal("msg")).toBe("The server took too long to answer");
    expect(s.trace().filter((r) => r.kind === "mock:response").map((r) => r.detail)).toEqual([
      "Erp.scan → timeout after 1000 ms",
      "Erp.item → timeout after 1000 ms, try 1 of 3",
      "Erp.item → timeout after 1000 ms, try 2 of 3",
      "Erp.item → timeout after 1000 ms, try 3 of 3",
    ]);
    s.dispose();
  });

  it("tests a waiting event's conditions again when its turn comes, and says what was skipped", async () => {
    const s = start({ scenarios: { a: {} } });
    for (const code of ["A", "LAST", "B", "C"]) s.run({ kind: "scan", code });
    await vi.advanceTimersByTimeAsync(2000);
    // B and C were in line when LAST ended the phase.
    expect(s.runtime.getLocal("done")).toBe("A LAST ");
    const skipped = "info Skipped, the conditions are not met: scanner.scan. Not true: “the phase is equal to 0”";
    expect(lines(s, "event")).toEqual([skipped, skipped]);

    // Nothing runs for a new scan either: both events say why.
    s.run({ kind: "scan", code: "D" });
    await vi.advanceTimersByTimeAsync(0);
    const last = s.log().filter((r) => r.level === "info").slice(-2);
    expect(last.map((r) => logText(app.view, r).split(": ").at(-1))).toEqual(["“the phase is equal to 7”", "“the phase is equal to 0”"]);
    expect(last.map((r) => logTarget(app.view, r.fields))).toEqual(app.view.stations[0]!.events.slice(2, 4).map((e) => e.node.path));
    // The other scan event did run for A, and a timer is no one's doing: details, not news.
    expect(s.log().filter((r) => r.level === "debug" && r.msg.startsWith("Skipped")).length).toBeGreaterThan(2);
    s.dispose();
  });
});
