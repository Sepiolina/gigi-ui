import { describe, expect, it } from "vitest";
import { LocalEngineClient } from "../engine/client.js";
import { loadWasm, memoryStorage, readRepoFile, wasmAvailable } from "../test-utils.js";
import {
  changesSince,
  compareVersions,
  endpointsOf,
  inventoryOf,
  lastPublish,
  nextPatch,
  publishChecks,
  recordPublish,
  unmockedEndpoints,
  withVersion,
} from "./publish-check.js";

describe("pre-publish checklist (A-33)", () => {
  it("compares and bumps versions", () => {
    expect(nextPatch("0.1.9")).toBe("0.1.10");
    expect(nextPatch("1.0")).toBeNull();
    expect(compareVersions("0.1.10", "0.1.9")).toBe(1);
    expect(compareVersions("1.0.0", "1.0")).toBe(0);
    expect(compareVersions("0.9.0", "1.0.0")).toBe(-1);
  });

  it("finds endpoints without a mock, honouring wildcards", () => {
    const eps = ["Mes.login", "Mes.scan", "Tools.log"];
    const mocks = JSON.stringify({ scenarios: { a: { "Mes.login": [] }, b: { "Tools.*": [] } } });
    expect(unmockedEndpoints(eps, mocks)).toEqual(["Mes.scan"]);
    expect(unmockedEndpoints(eps, JSON.stringify({ scenarios: { a: { "*": [] } } }))).toEqual([]);
    expect(unmockedEndpoints(eps, null)).toBeNull();
    expect(unmockedEndpoints(eps, "{oops")).toBeNull();
  });

  it("lists errors, version and mocks", () => {
    const last = { name: "a", version: "0.1.0", sequence: 1, at: 0, inventory: { stations: [], widgets: [], events: [], fields: [], endpoints: [] } };
    const states = (c: Parameters<typeof publishChecks>[0]) => publishChecks(c).map((i) => `${i.id}:${i.state}`);
    expect(states({ errors: 0, version: "0.1.0", last: null, endpoints: [], mocks: null })).toEqual(["errors:ok", "version:ok", "mocks:ok"]);
    expect(states({ errors: 2, version: "0.1.0", last, endpoints: ["A.b"], mocks: null })).toEqual(["errors:fail", "version:warn", "mocks:warn"]);
    expect(states({ errors: 0, version: "0.2.0", last, endpoints: ["A.b"], mocks: '{"scenarios":{"x":{"A.b":[]}}}' })).toEqual([
      "errors:ok",
      "version:ok",
      "mocks:ok",
    ]);
    expect(publishChecks({ errors: 0, version: "0.1.0", last, endpoints: ["A.b", "A.c"], mocks: '{"scenarios":{}}' })[2]?.detail).toBe("A.b, A.c");
  });

  it("summarises what changed, counting unnamed widgets", () => {
    const a = { stations: ["Main"], widgets: ["Main: Text", "Main: Button #go"], events: ["Main: on go.click"], fields: [], endpoints: [] };
    const b = { stations: ["Main", "Done"], widgets: ["Main: Text", "Main: Text"], events: ["Main: on go.click"], fields: ["global.n"], endpoints: [] };
    expect(changesSince(a, b)).toEqual([
      { kind: "stations", title: "Stations", added: ["Done"], removed: [] },
      { kind: "widgets", title: "Widgets", added: ["Main: Text"], removed: ["Main: Button #go"] },
      { kind: "fields", title: "Fields", added: ["global.n"], removed: [] },
    ]);
    expect(changesSince(a, a)).toEqual([]);
  });

  it("remembers the last publish per package", () => {
    const s = memoryStorage();
    expect(lastPublish("line", s)).toBeNull();
    recordPublish({ name: "line", version: "1.0.0", sequence: 4, at: 1, inventory: { stations: [], widgets: [], events: [], fields: [], endpoints: [] } }, s);
    expect(lastPublish("line", s)?.sequence).toBe(4);
  });

  it("bumps the version in the app header only", () => {
    const src = '/// note version "9"\napp "A \\"x\\"" version "0.1.0" start Main\n';
    const from = 0; // the header span starts at its doc comments
    expect(withVersion(src, from, "0.1.1")).toBe('/// note version "9"\napp "A \\"x\\"" version "0.1.1" start Main\n');
    expect(withVersion("station X {}", 0, "1")).toBeNull();
  });
});

describe("the tests in the checklist (A-66)", () => {
  const base = { errors: 0, version: "1.0.0", last: null, endpoints: [], mocks: null };
  const row = (tests: Parameters<typeof publishChecks>[0]["tests"], errors = 0) => publishChecks({ ...base, errors, tests }).find((i) => i.id === "tests");

  it("says whether they pass, and never stops a publish", () => {
    expect(row(undefined)).toBeUndefined();
    expect(row("running")?.state).toBe("wait");
    expect(row({ total: 3, failed: [] })).toEqual({ id: "tests", state: "ok", label: "All 3 tests passed" });
    expect(row({ total: 1, failed: [] })?.label).toBe("The test passed");
    expect(row({ total: 3, failed: ["A unit is scanned"] })).toMatchObject({ state: "warn", label: "1 of 3 tests failed" });
    expect(row({ total: 3, failed: ["A unit is scanned"] })?.detail).toContain("A unit is scanned");
    expect(row({ total: 0, failed: [], error: "Step 1 is empty" })).toMatchObject({ state: "warn", detail: "Step 1 is empty" });
    expect(row(null)?.label).toBe("No tests yet");
  });

  it("says nothing about them while the app has errors", () => {
    expect(row({ total: 3, failed: [] }, 2)).toBeUndefined();
  });
});

describe.runIf(wasmAvailable)("inventory of a real app", () => {
  it("names stations, widgets, events, fields and endpoints", async () => {
    const snap = await new LocalEngineClient(loadWasm()).open("file:///mes.gembarq", readRepoFile("examples/mes_station_rest.gembarq"));
    const inv = inventoryOf(snap.view);
    expect(inv.stations).toContain("Login");
    expect(inv.widgets).toContain("Login: Button #sign_in");
    expect(inv.events.some((e) => e.startsWith("Login: on sign_in.click"))).toBe(true);
    expect(endpointsOf(snap.view)).toEqual(["Mes.login", "Mes.items", "Mes.scan"]);
  });

  it("notes screens without a description (A-35)", () => {
    const base = { errors: 0, version: "1.0.0", last: null, endpoints: [], mocks: null };
    expect(publishChecks(base).some((i) => i.id === "docs")).toBe(false);
    expect(publishChecks({ ...base, undescribed: [] }).find((i) => i.id === "docs")?.state).toBe("ok");
    const docs = publishChecks({ ...base, undescribed: ["the app", "Login"] }).find((i) => i.id === "docs");
    expect(docs).toMatchObject({ state: "warn", label: "2 without a description" });
    expect(docs?.detail).toContain("the app, Login");
  });
});
