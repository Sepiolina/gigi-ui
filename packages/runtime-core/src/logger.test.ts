import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { FakeHost } from "@gembarq/host-bridge";
import type { IrApp } from "@gembarq/ir-types";
import { describe, expect, it } from "vitest";
import { GembarqRuntime, parseLogLevels, RuntimeLogger, VirtualClock, type LogLevels } from "./index.js";

// Amendment A-38: app and runtime logging.

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..", "..");

function loadGoldenIr(snapFile: string): IrApp {
  const raw = fs.readFileSync(path.join(repoRoot, "tests", "fixtures", "ir", snapFile), "utf8");
  return JSON.parse(raw.slice(raw.indexOf("\n{") + 1)) as IrApp;
}

async function signIn(status: number, body: unknown, logLevels?: LogLevels) {
  const host = new FakeHost();
  const clock = new VirtualClock(0);
  const rt = new GembarqRuntime({
    ir: loadGoldenIr("mes_station_rest.snap"),
    host,
    clock,
    config: { mes_base_url: "http://mes.local:8080", refresh_every: 5000 },
    ...(logLevels ? { logLevels } : {}),
  });
  rt.start();
  await rt.settle();
  const login = rt.getCurrentStationDef()!;
  const badge = login.locals.find((l) => l.name === "badge")!;
  rt.writeTwoWayBind({ scope: "local", slot: badge.slot, fields: [] }, "OP-17");
  rt.emitWidgetEvent("sign_in", "click");
  clock.advanceBy(42);
  host.resolveHttp(1, status, body);
  await rt.settle();
  const sent = host.logEntries.flatMap((e) => (e.op === "log" ? [e] : []));
  return { rt, sent };
}

describe("logging (A-38)", () => {
  it("logs app start, screens, API calls and the author's lines", async () => {
    const { rt, sent } = await signIn(200, { operatorId: "OP-17", displayName: "Somchai" });
    const lines = rt.logger.entries.map((e) => `${e.level} [${e.category}] ${e.msg}`);
    expect(lines).toEqual([
      "info [screen] App started",
      "info [screen] Screen opened: Login",
      "info [api] Mes.login answered 200 in 42 ms",
      "info [app] Signed in OP-17 on line L01",
      "info [screen] Screen opened: ShopFloor",
    ]);
    const login = rt.logger.entries.find((e) => e.category === "app")!;
    expect(login.fields).toEqual({ screen: "Login", event: "login" });
    const api = rt.logger.entries.find((e) => e.category === "api")!;
    expect(api.fields).toMatchObject({ api: "Mes", endpoint: "login", method: "POST", status: 200, ms: 42, event: "login" });
    // Everything goes to the host with its category and the app's name; bodies never do.
    expect(sent.map((e) => e.level)).toEqual(["info", "info", "info", "info", "info"]);
    expect(sent[3]!.fields).toMatchObject({ category: "app", msg: "Signed in OP-17 on line L01", app: "MES Station (REST)" });
    expect(JSON.stringify(sent)).not.toContain("Somchai");
    // The author's line is in the trace too.
    expect(rt.trace.byKind("log").map((e) => e.detail)).toEqual(["info: Signed in OP-17 on line L01"]);
  });

  it("logs failures as warnings and errors", async () => {
    const { rt } = await signIn(401, "no such badge");
    const lines = rt.logger.entries.map((e) => `${e.level} [${e.category}] ${e.msg}`);
    expect(lines).toContain("warn [api] Mes.login answered 401 in 42 ms");
    expect(lines).toContain("warn [app] Unknown badge OP-17");
  });

  it("drops what the levels leave out, before it reaches the host", async () => {
    const { rt, sent } = await signIn(200, { operatorId: "OP-17", displayName: "Somchai" }, { screen: "off", api: "warn", event: "debug" });
    const cats = new Set(rt.logger.entries.map((e) => e.category));
    expect(cats.has("screen")).toBe(false);
    expect(cats.has("api")).toBe(false);
    expect(rt.logger.entries.some((e) => e.msg === "Event started: login")).toBe(true);
    expect(rt.logger.entries.some((e) => e.msg === "Event finished: login" && e.fields["outcome"] === "goto")).toBe(true);
    expect(sent.length).toBe(rt.logger.entries.length);
  });

  it("parses level settings and keeps a bounded history", () => {
    expect(parseLogLevels({ app: "debug", api: "loud", host: "trace" })).toEqual({ app: "debug" });
    const host = new FakeHost();
    const log = new RuntimeLogger(host, new VirtualClock(0));
    const seen: string[] = [];
    log.onEntry((e) => seen.push(e.msg));
    for (let i = 0; i < 1005; i++) log.log("app", "info", `line ${i}`);
    log.log("app", "debug", "hidden");
    expect(log.entries).toHaveLength(1000);
    expect(log.entries[0]!.msg).toBe("line 5");
    expect(seen).toHaveLength(1005);
  });
});
