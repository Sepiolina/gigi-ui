import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IrAction, IrApp, IrHandler, IrStation } from "@gembarq/ir-types";
import { describe, expect, it } from "vitest";
import {
  isEnumValue,
  runConformanceScenario,
  type ConformanceStep,
  type RuntimeValue,
} from "./index.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..", "..", "..");
const irFixturesDir = path.join(repoRoot, "tests", "fixtures", "ir");
const conformanceDir = path.join(repoRoot, "tests", "conformance");

function loadGoldenIr(snapFile: string): IrApp {
  const raw = fs.readFileSync(path.join(irFixturesDir, snapFile), "utf8");
  const jsonStart = raw.indexOf("\n{");
  if (jsonStart < 0) throw new Error(`Invalid snapshot: ${snapFile}`);
  return JSON.parse(raw.slice(jsonStart + 1)) as IrApp;
}

interface JsonConformanceFixture {
  readonly name: string;
  readonly irSnapshot: string;
  readonly config?: Readonly<Record<string, RuntimeValue>>;
  readonly steps: readonly ConformanceStep[];
}

function loadConformanceFixture(filename: string): JsonConformanceFixture {
  return JSON.parse(
    fs.readFileSync(path.join(conformanceDir, filename), "utf8"),
  ) as JsonConformanceFixture;
}

/** Helper to construct compact synthetic IRs for targeted policy & edge-case tests. */
function makeSyntheticIr(opts: {
  globals?: IrApp["globals"];
  apis?: IrApp["apis"];
  appBehaviors?: IrApp["app_scope"]["behaviors"];
  appHandlers?: IrHandler[];
  stations: IrStation[];
}): IrApp {
  return {
    ir_version: 1,
    app: { name: "Synthetic", version: "0.1.0", lang: 1, theme: null, start_station: 0 },
    requires: { behaviors: [], host_capabilities: [] },
    config: [],
    types: [],
    enums: [],
    globals: opts.globals ?? [],
    apis: opts.apis ?? [],
    app_scope: {
      behaviors: opts.appBehaviors ?? [],
      handlers: opts.appHandlers ?? [],
    },
    stations: opts.stations,
    source_map: { file: "synthetic.gembarq" },
  };
}

function makeSimpleApi(): IrApp["apis"] {
  return [
    {
      id: 0,
      name: "Api",
      base_url: { kind: "literal", value: "http://local" },
      auth: { kind: "none" },
      timeout_ms: 5000,
      retry: null,
      headers: {},
      max_response_bytes: null,
      json_case: null,
      endpoints: [
        {
          id: 0,
          name: "work",
          method: "POST",
          path: [{ seg: "lit", text: "/work" }],
          body_mode: "json",
          idempotent: false,
          timeout_ms: null,
          retry: null,
          params: [{ name: "item", kind: "body", ty: { k: "string" } }],
          response: { k: "string" },
        },
      ],
    },
  ];
}

describe("PR-07 conformance suite (RFC-001 §9)", () => {
  it("1. double-scan dropped with feedback cue on mes_station_rest", async () => {
    const fixture = loadConformanceFixture("double_scan_dropped.json");
    const res = await runConformanceScenario({
      name: fixture.name,
      ir: loadGoldenIr(fixture.irSnapshot),
      steps: fixture.steps,
      ...(fixture.config !== undefined ? { config: fixture.config } : {}),
    });

    // Only 1 scan HTTP request (req#3) was sent; second scan at t=105 was dropped with Cue.Warn.
    const scanReqs = res.host.logEntries.filter(
      (e) => e.op === "http_request" && e.spec.endpoint === "scan",
    );
    expect(scanReqs).toHaveLength(1);
    expect(res.runtime.trace.byKind("policy:dropped")).toHaveLength(1);
    expect(res.host.audioCues).toEqual(["warn", "pass"]);

    // After req#3 succeeded and banner_reset fired at t=3400, phase returned to Idle & scans_today == 1.
    expect(res.runtime.getGlobal("scans_today")).toBe(1);
    const phase = res.runtime.getLocal("phase");
    expect(isEnumValue(phase) && phase.name).toBe("Idle");
    expect(res.runtime.getLocal("active_item")).toBeNull();
    res.runtime.dispose();
  });

  it("2. station.exit cancels timers, requests, and listeners; late responses are ignored; re-entry is fresh", async () => {
    const fixture = loadConformanceFixture("station_exit_teardown.json");
    const ir = loadGoldenIr(fixture.irSnapshot);
    const res = await runConformanceScenario({
      name: fixture.name,
      ir,
      steps: fixture.steps,
      ...(fixture.config !== undefined ? { config: fixture.config } : {}),
    });

    // We are back on Login (epoch=3); ShopFloor (epoch=2) was torn down cleanly.
    expect(res.runtime.currentStationName).toBe("Login");
    expect(res.runtime.currentEpoch).toBe(3);

    // Synchronous station.exit ran BEFORE abort and emitted toast.
    expect(res.runtime.toasts.some((t) => t.text === "Leaving shop floor")).toBe(true);
    const exitIdx = res.runtime.trace.events.findIndex((e) => e.kind === "station:exit");
    const toastIdx = res.runtime.trace.events.findIndex(
      (e) => e.kind === "toast" && e.detail.includes("Leaving shop floor"),
    );
    const abortIdx = res.runtime.trace.events.findIndex(
      (e) => e.kind === "scope:abort" && e.detail.includes("ShopFloor"),
    );
    expect(exitIdx).toBeGreaterThan(-1);
    expect(toastIdx).toBeGreaterThan(exitIdx);
    expect(abortIdx).toBeGreaterThan(toastIdx);

    // Host scope was closed and in-flight scan req#3 was cancelled.
    expect(res.host.closedScopes.has("station:ShopFloor#2")).toBe(true);
    expect(
      res.host.logEntries.some((e) => e.op === "http_cancelled" && e.reqId === 3),
    ).toBe(true);

    // Late response at t=300 was ignored — scans_today stayed 0 and no pass audio played.
    expect(
      res.runtime.trace.byKind("host:result_ignored").some((e) => e.detail === "req#3"),
    ).toBe(true);
    expect(res.runtime.getGlobal("scans_today")).toBe(0);
    expect(res.host.audioCues).toEqual([]);

    // 0 active timers left on VirtualClock (ShopFloor refresh & banner_reset both cancelled).
    expect(res.clock.activeTimerCount).toBe(0);
    // No refresh requests fired during the 20s advance after leaving ShopFloor.
    const refreshReqs = res.host.logEntries.filter(
      (e) => e.op === "http_request" && e.spec.endpoint === "items",
    );
    expect(refreshReqs).toHaveLength(1); // Only the initial immediate tick on ShopFloor entry.

    res.runtime.dispose();
  });

  it("3. app-scope F12 hotkey resets globals, cancels in-flight station request, and switches to Login", async () => {
    const fixture = loadConformanceFixture("app_scope_f12_logout.json");
    const res = await runConformanceScenario({
      name: fixture.name,
      ir: loadGoldenIr(fixture.irSnapshot),
      steps: fixture.steps,
      ...(fixture.config !== undefined ? { config: fixture.config } : {}),
    });

    expect(res.runtime.currentStationName).toBe("Login");
    expect(res.runtime.getGlobal("operator_id")).toBeNull();
    expect(res.runtime.getGlobal("operator_name")).toBe("");
    // line_id was NOT reset by the app-scope handler (writable_by [Login]).
    expect(res.runtime.getGlobal("line_id")).toBe("L01");
    expect(res.clock.activeTimerCount).toBe(0);
    expect(
      res.runtime.trace.byKind("host:result_ignored").some((e) => e.detail === "req#3"),
    ).toBe(true);
    expect(res.runtime.getGlobal("scans_today")).toBe(0);
    res.runtime.dispose();
  });

  it("4. queue policy preserves FIFO order, handles drop_newest & drop_oldest overflow, and clears on exit", async () => {
    const makeQueueIr = (overflow: "drop_newest" | "drop_oldest") =>
      makeSyntheticIr({
        apis: makeSimpleApi(),
        stations: [
          {
            id: 0,
            name: "Main",
            title: null,
            locals: [
              { slot: 0, name: "processed", ty: { k: "list", of: { k: "string" } }, init: { op: "list", items: [] } },
            ],
            behaviors: [],
            layout: [
              { id: 0, kind: "Button", name: "go", props: {}, binds: {}, children: [], src: [0, 0] },
              { id: 1, kind: "Button", name: "leave", props: {}, binds: {}, children: [], src: [0, 0] },
            ],
            handlers: [
              {
                id: 0,
                label: null,
                trigger: { kind: "widget", widget: 0, event: "click" },
                binders: ["item"],
                policy: { kind: "queue", max: 2, overflow },
                guard: [],
                body: [
                  {
                    act: "match",
                    scrutinee: {
                      op: "await_endpoint",
                      api: 0,
                      endpoint: 0,
                      args: [{ op: "binder", name: "item" }],
                    },
                    arms: [
                      {
                        pat: { pat: "construct", ctor: "Ok", args: [{ pat: "bind", name: "v" }] },
                        body: [
                          {
                            act: "set",
                            place: { scope: "local", slot: 0, fields: [] },
                            op: "+=",
                            value: { op: "binder", name: "v" },
                            src: [0, 0],
                          },
                        ],
                      },
                      { pat: { pat: "wildcard" }, body: [] },
                    ],
                    src: [0, 0],
                  },
                ],
                src: [0, 0],
              },
              {
                id: 1,
                label: null,
                trigger: { kind: "widget", widget: 1, event: "click" },
                binders: [],
                policy: { kind: "drop_if_busy", feedback: null },
                guard: [],
                body: [{ act: "goto", station: 1, src: [0, 0] }],
                src: [0, 0],
              },
            ],
          },
          {
            id: 1,
            name: "Other",
            title: null,
            locals: [],
            behaviors: [],
            layout: [],
            handlers: [],
          },
        ],
      });

    // drop_newest: A runs, [B, C] queued, D dropped -> processed = ["A", "B", "C"].
    const dropNewest = await runConformanceScenario({
      name: "queue_drop_newest",
      ir: makeQueueIr("drop_newest"),
      steps: [
        { atMs: 0, action: { kind: "widget", widget: "go", event: "click", binders: ["A"] } },
        { atMs: 1, action: { kind: "widget", widget: "go", event: "click", binders: ["B"] } },
        { atMs: 2, action: { kind: "widget", widget: "go", event: "click", binders: ["C"] } },
        { atMs: 3, action: { kind: "widget", widget: "go", event: "click", binders: ["D"] } },
        { atMs: 10, action: { kind: "http_resolve", reqId: 1, status: 200, body: "A" } },
        { atMs: 20, action: { kind: "http_resolve", reqId: 2, status: 200, body: "B" } },
        { atMs: 30, action: { kind: "http_resolve", reqId: 3, status: 200, body: "C" } },
      ],
    });
    expect(dropNewest.runtime.getLocal("processed")).toEqual(["A", "B", "C"]);
    expect(dropNewest.runtime.trace.byKind("policy:queue_overflow")).toHaveLength(1);
    dropNewest.runtime.dispose();

    // drop_oldest: A runs, [B, C] queued, D evicts B -> [C, D] -> processed = ["A", "C", "D"].
    const dropOldest = await runConformanceScenario({
      name: "queue_drop_oldest",
      ir: makeQueueIr("drop_oldest"),
      steps: [
        { atMs: 0, action: { kind: "widget", widget: "go", event: "click", binders: ["A"] } },
        { atMs: 1, action: { kind: "widget", widget: "go", event: "click", binders: ["B"] } },
        { atMs: 2, action: { kind: "widget", widget: "go", event: "click", binders: ["C"] } },
        { atMs: 3, action: { kind: "widget", widget: "go", event: "click", binders: ["D"] } },
        { atMs: 10, action: { kind: "http_resolve", reqId: 1, status: 200, body: "A" } },
        { atMs: 20, action: { kind: "http_resolve", reqId: 2, status: 200, body: "C" } },
        { atMs: 30, action: { kind: "http_resolve", reqId: 3, status: 200, body: "D" } },
      ],
    });
    expect(dropOldest.runtime.getLocal("processed")).toEqual(["A", "C", "D"]);
    dropOldest.runtime.dispose();

    // Queue cleared on station exit: A runs, B queued, leave -> Other -> req#1 late resolve does NOT start B.
    const exitClears = await runConformanceScenario({
      name: "queue_cleared_on_exit",
      ir: makeQueueIr("drop_newest"),
      steps: [
        { atMs: 0, action: { kind: "widget", widget: "go", event: "click", binders: ["A"] } },
        { atMs: 1, action: { kind: "widget", widget: "go", event: "click", binders: ["B"] } },
        { atMs: 5, action: { kind: "widget", widget: "leave", event: "click" } },
        { atMs: 10, action: { kind: "http_resolve", reqId: 1, status: 200, body: "A" } },
      ],
    });
    expect(exitClears.runtime.currentStationName).toBe("Other");
    expect(exitClears.host.logEntries.filter((e) => e.op === "http_request")).toHaveLength(1);
    exitClears.runtime.dispose();
  });

  it("5. cancel_previous aborts in-flight run, keeps pre-await writes (D-06), ignores stale response", async () => {
    const ir = makeSyntheticIr({
      apis: makeSimpleApi(),
      stations: [
        {
          id: 0,
          name: "Search",
          title: null,
          locals: [
            { slot: 0, name: "started_count", ty: { k: "int" }, init: { op: "int", value: 0 } },
            { slot: 1, name: "result", ty: { k: "string" }, init: { op: "string", value: "" } },
          ],
          behaviors: [],
          layout: [
            { id: 0, kind: "TextInput", name: "q", props: {}, binds: {}, children: [], src: [0, 0] },
          ],
          handlers: [
            {
              id: 0,
              label: null,
              trigger: { kind: "widget", widget: 0, event: "changed" },
              binders: ["term"],
              policy: { kind: "cancel_previous" },
              guard: [],
              body: [
                {
                  act: "set",
                  place: { scope: "local", slot: 0, fields: [] },
                  op: "+=",
                  value: { op: "int", value: 1 },
                  src: [0, 0],
                },
                {
                  act: "match",
                  scrutinee: {
                    op: "await_endpoint",
                    api: 0,
                    endpoint: 0,
                    args: [{ op: "binder", name: "term" }],
                  },
                  arms: [
                    {
                      pat: { pat: "construct", ctor: "Ok", args: [{ pat: "bind", name: "v" }] },
                      body: [
                        {
                          act: "set",
                          place: { scope: "local", slot: 1, fields: [] },
                          op: "=",
                          value: { op: "binder", name: "v" },
                          src: [0, 0],
                        },
                      ],
                    },
                    { pat: { pat: "wildcard" }, body: [] },
                  ],
                  src: [0, 0],
                },
              ],
              src: [0, 0],
            },
          ],
        },
      ],
    });

    const res = await runConformanceScenario({
      name: "cancel_previous",
      ir,
      steps: [
        { atMs: 0, action: { kind: "widget", widget: "q", event: "changed", binders: ["first"] } },
        { atMs: 5, action: { kind: "widget", widget: "q", event: "changed", binders: ["second"] } },
        // Resolve cancelled req#1 AFTER req#2 already succeeded.
        { atMs: 20, action: { kind: "http_resolve", reqId: 2, status: 200, body: "RES-SECOND" } },
        { atMs: 30, action: { kind: "http_resolve", reqId: 1, status: 200, body: "RES-STALE-FIRST" } },
      ],
    });

    // D-06: pre-await write from cancelled run #1 stayed (started_count == 2).
    expect(res.runtime.getLocal("started_count")).toBe(2);
    // Stale response #1 ignored; result remains RES-SECOND.
    expect(res.runtime.getLocal("result")).toBe("RES-SECOND");
    expect(res.runtime.trace.byKind("policy:cancel_previous")).toHaveLength(1);
    expect(
      res.host.logEntries.some((e) => e.op === "http_cancelled" && e.reqId === 1),
    ).toBe(true);
    expect(
      res.runtime.trace.byKind("host:result_ignored").some((e) => e.detail === "req#1"),
    ).toBe(true);
    res.runtime.dispose();
  });

  it("6. change triggers coalesce multiple writes per segment and suppress no-op round-trips", async () => {
    const ir = makeSyntheticIr({
      stations: [
        {
          id: 0,
          name: "Main",
          title: null,
          locals: [
            { slot: 0, name: "x", ty: { k: "int" }, init: { op: "int", value: 0 } },
            { slot: 1, name: "log", ty: { k: "list", of: { k: "string" } }, init: { op: "list", items: [] } },
          ],
          behaviors: [],
          layout: [
            { id: 0, kind: "Button", name: "multi", props: {}, binds: {}, children: [], src: [0, 0] },
            { id: 1, kind: "Button", name: "noop", props: {}, binds: {}, children: [], src: [0, 0] },
          ],
          handlers: [
            {
              id: 0,
              label: null,
              trigger: { kind: "widget", widget: 0, event: "click" },
              binders: [],
              policy: { kind: "drop_if_busy", feedback: null },
              guard: [],
              body: [
                { act: "set", place: { scope: "local", slot: 0, fields: [] }, op: "=", value: { op: "int", value: 1 }, src: [0, 0] },
                { act: "set", place: { scope: "local", slot: 0, fields: [] }, op: "=", value: { op: "int", value: 2 }, src: [0, 0] },
                { act: "set", place: { scope: "local", slot: 0, fields: [] }, op: "=", value: { op: "int", value: 5 }, src: [0, 0] },
              ],
              src: [0, 0],
            },
            {
              id: 1,
              label: null,
              trigger: { kind: "widget", widget: 1, event: "click" },
              binders: [],
              policy: { kind: "drop_if_busy", feedback: null },
              guard: [],
              body: [
                { act: "set", place: { scope: "local", slot: 0, fields: [] }, op: "=", value: { op: "int", value: 99 }, src: [0, 0] },
                { act: "set", place: { scope: "local", slot: 0, fields: [] }, op: "=", value: { op: "int", value: 5 }, src: [0, 0] },
              ],
              src: [0, 0],
            },
            {
              id: 2,
              label: null,
              trigger: { kind: "change", place: { scope: "local", slot: 0, fields: [] } },
              binders: ["old", "next"],
              policy: { kind: "drop_if_busy", feedback: null },
              guard: [],
              body: [
                {
                  act: "set",
                  place: { scope: "local", slot: 1, fields: [] },
                  op: "+=",
                  value: {
                    op: "interp",
                    parts: [
                      { part: "expr", expr: { op: "binder", name: "old" } },
                      { part: "lit", text: "->" },
                      { part: "expr", expr: { op: "binder", name: "next" } },
                    ],
                  },
                  src: [0, 0],
                },
              ],
              src: [0, 0],
            },
          ],
        },
      ],
    });

    const res = await runConformanceScenario({
      name: "change_coalescing",
      ir,
      steps: [
        { atMs: 0, action: { kind: "widget", widget: "multi", event: "click" } },
        { atMs: 10, action: { kind: "widget", widget: "noop", event: "click" } },
      ],
    });

    // Only one coalesced change fired (0->5); the 5->99->5 round-trip fired 0 changes.
    expect(res.runtime.getLocal("log")).toEqual(["0->5"]);
    res.runtime.dispose();
  });

  it("7. change cascade limit (depth 32) raises runtime fault and dispatches app.error", async () => {
    const ir = makeSyntheticIr({
      globals: [
        { slot: 0, name: "last_error", ty: { k: "string" }, init: { op: "string", value: "" }, writable_by: null },
      ],
      appHandlers: [
        {
          id: 0,
          label: null,
          trigger: { kind: "app_lifecycle", event: "error" },
          binders: ["err"],
          policy: { kind: "drop_if_busy", feedback: null },
          guard: [],
          body: [
            {
              act: "set",
              place: { scope: "global", slot: 0, fields: [] },
              op: "=",
              value: { op: "binder", name: "err" },
              src: [0, 0],
            },
          ],
          src: [0, 0],
        },
      ],
      stations: [
        {
          id: 0,
          name: "Loop",
          title: null,
          locals: [{ slot: 0, name: "n", ty: { k: "int" }, init: { op: "int", value: 0 } }],
          behaviors: [],
          layout: [{ id: 0, kind: "Button", name: "kick", props: {}, binds: {}, children: [], src: [0, 0] }],
          handlers: [
            {
              id: 0,
              label: null,
              trigger: { kind: "widget", widget: 0, event: "click" },
              binders: [],
              policy: { kind: "drop_if_busy", feedback: null },
              guard: [],
              body: [
                { act: "set", place: { scope: "local", slot: 0, fields: [] }, op: "+=", value: { op: "int", value: 1 }, src: [0, 0] },
              ],
              src: [0, 0],
            },
            {
              id: 1,
              label: null,
              trigger: { kind: "change", place: { scope: "local", slot: 0, fields: [] } },
              binders: ["_old", "_new"],
              policy: { kind: "drop_if_busy", feedback: null },
              guard: [],
              body: [
                { act: "set", place: { scope: "local", slot: 0, fields: [] }, op: "+=", value: { op: "int", value: 1 }, src: [0, 0] },
              ],
              src: [0, 0],
            },
          ],
        },
      ],
    });

    const res = await runConformanceScenario({
      name: "change_cascade_limit",
      ir,
      steps: [{ atMs: 0, action: { kind: "widget", widget: "kick", event: "click" } }],
    });

    // Stopped at depth 32 -> fault raised -> app.error received message -> writes up to 33 kept.
    expect(res.runtime.getLocal("n")).toBe(33);
    expect(String(res.runtime.getGlobal("last_error"))).toContain("change cascade limit");
    expect(res.runtime.trace.byKind("fault")).toHaveLength(1);
    res.runtime.dispose();
  });

  it("8. dispatch order station->app with liveness re-check and self-goto resets local state", async () => {
    const appendOrder = (tag: string): IrAction => ({
      act: "set",
      place: { scope: "global", slot: 0, fields: [] },
      op: "+=",
      value: { op: "string", value: tag },
      src: [0, 0],
    });

    const ir = makeSyntheticIr({
      globals: [
        { slot: 0, name: "order", ty: { k: "list", of: { k: "string" } }, init: { op: "list", items: [] }, writable_by: null },
      ],
      appBehaviors: [{ id: 0, kind: "KeyInput", name: "keys", props: {}, src: [0, 0] }],
      appHandlers: [
        {
          id: 0,
          label: null,
          trigger: { kind: "app_behavior", behavior: 0, event: "hotkey" },
          binders: [],
          policy: { kind: "drop_if_busy", feedback: null },
          guard: [],
          body: [appendOrder("app")],
          src: [0, 0],
        },
      ],
      stations: [
        {
          id: 0,
          name: "A",
          title: null,
          locals: [{ slot: 0, name: "counter", ty: { k: "int" }, init: { op: "int", value: 10 } }],
          behaviors: [],
          layout: [],
          handlers: [
            {
              id: 0,
              label: null,
              trigger: { kind: "app_behavior", behavior: 0, event: "hotkey" },
              binders: [],
              policy: { kind: "drop_if_busy", feedback: null },
              guard: [],
              body: [
                { act: "set", place: { scope: "local", slot: 0, fields: [] }, op: "=", value: { op: "int", value: 999 }, src: [0, 0] },
                appendOrder("station-1"),
                { act: "goto", station: 0, src: [0, 0] }, // Self-goto resets A!
              ],
              src: [0, 0],
            },
            {
              id: 1,
              label: null,
              trigger: { kind: "app_behavior", behavior: 0, event: "hotkey" },
              binders: [],
              policy: { kind: "drop_if_busy", feedback: null },
              guard: [],
              body: [appendOrder("station-2-MUST-BE-SKIPPED")],
              src: [0, 0],
            },
          ],
        },
      ],
    });

    const res = await runConformanceScenario({
      name: "dispatch_order_and_self_goto",
      ir,
      steps: [
        { atMs: 0, action: { kind: "behavior", scope: "app", behavior: "keys", event: "hotkey" } },
      ],
    });

    // station-1 ran -> self-goto exited A (skipping station-2 on old epoch) -> app handler still ran!
    expect(res.runtime.getGlobal("order")).toEqual(["station-1", "app"]);
    // Self-goto incremented epoch (1 -> 2) and re-initialized local.counter back to 10.
    expect(res.runtime.currentEpoch).toBe(2);
    expect(res.runtime.getLocal("counter")).toBe(10);
    res.runtime.dispose();
  });
});
