import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { IrApp, IrTy } from "@gembarq/ir-types";
import { MockHost, parseScenarioFile, type MockScenarioFile } from "@gembarq/mock-sim";
import { decodeWireValue, sampleWireValue } from "@gembarq/runtime-core";
import { describe, expect, it } from "vitest";
import { LocalEngineClient } from "../engine/client.js";
import { starterScenarios } from "../preview/sample-mocks.js";
import { loadWasm, readRepoFile, repoRoot, wasmAvailable } from "../test-utils.js";
import { mended, misfits } from "./fits.js";
import { fileText, READY_SCENARIOS, readyCases, resourcesOf, targetsOf, withCase, withResource, withScenario } from "./made-up-server.js";
import { checkServers, ownKeys, type Finding, type TestScenario } from "./server-checks.js";
import { collectionRowType, columnTypes, isNumbered, newRowGaps, recordFiles } from "./server-data.js";

function ir(name: string): IrApp {
  const raw = readRepoFile(`tests/fixtures/ir/${name}.snap`);
  return JSON.parse(raw.slice(raw.indexOf("\n{") + 1)) as IrApp;
}
const mes = ir("mes_station_rest");
const orders = ir("rest_orders");
const mocks = (name: string): MockScenarioFile => JSON.parse(readRepoFile(`examples/${name}.mocks.json`)) as MockScenarioFile;
const check = (app: IrApp, file: MockScenarioFile, tests?: readonly TestScenario[]): readonly Finding[] => checkServers(app, file, Object.keys(file.scenarios)[0]!, tests);
const texts = (list: readonly Finding[]): string[] => list.map((f) => `${f.where}: ${f.text}`);
/** Presses every fix, one after the other, until none is left. */
function fixed(app: IrApp, file: MockScenarioFile): MockScenarioFile {
  let now = file;
  for (let n = 0; n < 40; n++) {
    const next = check(app, now).find((f) => f.fix);
    if (!next) return now;
    now = next.fix!.apply();
    expect(parseScenarioFile(fileText(now))).toMatchObject({ ok: true });
  }
  throw new Error("the fixes go round in circles");
}

describe("data that fits (A-73)", () => {
  const order = orders.types.find((t) => t.name === "Order")!.ty;

  it("says in plain words what does not fit, and mends it", () => {
    const bad = { id: "A", part_no: 12, quantity: "5", status: "OPEN", note: null, version: 1.5 };
    expect(misfits(bad, order, orders, "camel").map((m) => m.text)).toEqual([
      "“part_no” should be a text.",
      "“quantity” should be a whole number.",
      "“status” should be one of open, hold, done.",
      "“version” should be a whole number.",
      "“updatedAt” is missing.",
    ]);
    expect(mended(bad, order, orders, "camel")).toEqual({ id: "A", part_no: "12", quantity: 5, status: "open", note: null, version: 2, updatedAt: "2026-01-01T08:01:00Z" });
    // A field under a slightly other name keeps its value.
    const { part_no, ...rest } = bad;
    const other = { ...rest, PartNo: "P-1" };
    expect(part_no).toBe(12);
    expect(misfits(other, order, orders, "camel")[0]!.text).toBe("“partNo” is missing. The data calls it “PartNo”.");
    expect(mended(other, order, orders, "camel")).toMatchObject({ partNo: "P-1" });
    expect(mended(other, order, orders, "camel")).not.toHaveProperty("PartNo");
    expect(misfits([{ ...bad }], { k: "list", of: order }, orders, "camel")[1]!.text).toBe("“quantity” in row 1 should be a whole number.");
    expect(misfits(null, order, orders, "camel")[0]!.text).toBe("The data is empty, but should be a record with fields.");
  });

  it("agrees with the running app, whatever is wrong", () => {
    let seed = 11;
    const pick = <T>(list: readonly T[]): T => list[(seed = (seed * 48_271) % 2_147_483_647) % list.length]!;
    const spoil = (v: unknown): unknown => {
      if (typeof v === "object" && v !== null && pick([1, 2, 3, 4]) > 1) {
        if (Array.isArray(v)) return v.map((x, i) => (i === 0 ? spoil(x) : x));
        const keys = Object.keys(v);
        if (keys.length === 0) return v;
        const k = pick(keys);
        const next = { ...(v as Record<string, unknown>) };
        if (pick([true, false, false])) delete next[k];
        else next[k] = spoil(next[k]);
        return next;
      }
      return pick<unknown>([null, "", "7", 7, 1.5, true, [], {}, "open", "2026-01-01", undefined]);
    };
    for (const app of [mes, orders, ir("record_store"), ir("tool_batch_processor")]) {
      for (const a of app.apis) {
        for (const e of a.endpoints) {
          const good = sampleWireValue(e.response, app, a.json_case);
          expect(misfits(good, e.response, app, a.json_case)).toEqual([]);
          for (let n = 0; n < 150; n++) {
            const v = spoil(good);
            const ok = decodeWireValue(v, e.response, app, a.json_case).ok;
            expect([JSON.stringify(v), misfits(v, e.response, app, a.json_case).length === 0]).toEqual([JSON.stringify(v), ok]);
            expect(decodeWireValue(mended(v, e.response, app, a.json_case), e.response, app, a.json_case).ok).toBe(true);
          }
        }
      }
    }
  });
});

describe("checks of the made-up servers (A-73)", () => {
  it("has nothing to say about what Studio makes itself", () => {
    for (const app of [mes, orders]) {
      const start = starterScenarios(app);
      expect(texts(check(app, start))).toEqual([]);
      for (const kind of READY_SCENARIOS.filter((k) => k !== "slow")) expect(texts(check(app, withScenario(app, start, "happy_path", kind).file))).toEqual([]);
      for (const t of app.apis.flatMap(targetsOf)) for (const r of readyCases(app, t)) expect(texts(check(app, withCase(app, { scenarios: { a: {} } }, "a", t, r.rule)))).toEqual([]);
    }
  });

  it.runIf(wasmAvailable)("finds nothing wrong in the examples", async () => {
    const client = new LocalEngineClient(loadWasm());
    const names = readdirSync(path.join(repoRoot, "examples")).filter((n) => n.endsWith(".mocks.json")).map((n) => n.replace(".mocks.json", ""));
    expect(names.length).toBeGreaterThan(5);
    for (const name of names) {
      await client.open(name, readFileSync(path.join(repoRoot, "examples", `${name}.gembarq`), "utf8"));
      const app = (JSON.parse((await client.build(name, `${name}.gembarq`))!) as { ir: IrApp }).ir;
      expect([name, ...texts(check(app, mocks(name)))]).toEqual([name]);
    }
  });

  it("finds an answer that the app cannot read, and makes it fit", () => {
    const file: MockScenarioFile = { scenarios: { a: { "Mes.login": [{ status: 200, body: { operatorId: 7 } }, { off: true, body: 1 }], "OrderServer.order": [{ status: 204 }] } } };
    const found = check(mes, file).filter((f) => f.where.startsWith("Mes.login"));
    expect(found[0]).toMatchObject({ level: "wrong", where: "Mes.login · Every call", spot: { kind: "case", scenario: "a", key: "Mes.login", index: 0 } });
    expect(check(mes, fixed(mes, file))).toEqual([]);
    const none = check(orders, file).find((f) => f.where.startsWith("OrderServer.order"))!;
    expect(none.text).toBe("It answers without data (204), but the app needs data here.");
    expect(none.fix!.apply().scenarios["a"]!["OrderServer.order"]![0]).toMatchObject({ status: 200, body: { id: "id 1" } });
    // One answer for every request seldom fits them all.
    expect(texts(check(orders, { scenarios: { a: { "OrderServer.*": [{ body: { id: 1 } }] } } }))[0]).toContain("OrderServer.* · Every call: For “orders”:");
  });

  it("finds the cases of a request with a new name, and moves them", () => {
    const old: MockScenarioFile = { scenarios: { a: { "Mes.sign_in": [{ status: 401 }] }, b: { "Mes.logn": [{ status: 401 }], "Mes.scan_unit": [{ fault: "network" }] } } };
    const f = check(mes, old).find((x) => x.where === "Mes.logn")!;
    expect(f.text).toBe("The app has no request “Mes.logn” any more. Is it “Mes.login” now?");
    expect(Object.keys(f.fix!.apply().scenarios["b"]!)).toContain("Mes.login");
    const gone = check(mes, old).find((x) => x.where === "Mes.sign_in")!;
    expect([gone.text, gone.fix!.label, gone.fix!.apply().scenarios["a"]]).toEqual(["The app has no request “Mes.sign_in” any more.", "Delete its cases", {}]);
    // The whole server has a new name.
    const renamed = check(orders, { scenarios: { a: { "Orders.update": [{ status: 412 }] } } })[0]!;
    expect(renamed.fix!.apply().scenarios["a"]).toEqual({ "OrderServer.update": [{ status: 412 }] });
  });

  it("finds cases that never answer, are too slow, or leave calls without one", () => {
    const file: MockScenarioFile = {
      scenarios: { a: { "OrderServer.update": [
        { name: "Typo", match: { "body.quantty": "1" }, status: 422 },
        { name: "By header", match: { "headers.if-match": "1" }, status: 412 },
        { name: "Slow", match: { path: "/orders/1" }, status: 404, latency_ms: 9000 },
      ] } },
    };
    expect(texts(check(orders, file))).toEqual([
      "OrderServer.update · Typo: It waits for “quantty”, which this request does not send, so it never answers.",
      "OrderServer.update · Slow: It takes 9 seconds, but the app gives up after 5.",
      "OrderServer.update: Calls that fit none of its cases get no answer.",
    ]);
    expect(texts(check(orders, fixed(orders, file))).every((t) => t.includes("never has a turn"))).toBe(true);
  });

  it("checks rows: keys, types, what new ones need, and requests they cannot answer", () => {
    const row = { id: "WO-1", partNo: "P", quantity: 1, status: "open", note: null, version: 1, updatedAt: "2026-01-01T00:00:00Z" };
    const file: MockScenarioFile = {
      scenarios: { a: { "OrderServer.*": [{ collection: "orders" }] } },
      collections: { orders: { path: "/orders", answer: { items: "$rows", total: "$total" }, rows: [row, { ...row, quantity: "2" }, { ...row, id: "" }] } },
    };
    expect(texts(check(orders, file))).toEqual([
      "Rows of “orders”: Two rows have the id “WO-1”; the app only ever reaches the first.",
      "Rows of “orders”: “quantity” in row 2 should be a whole number.",
      "Rows of “orders”: A row that the app adds has no “status”, “version”, “updatedAt”, which it needs in the answer.",
    ]);
    const good = fixed(orders, file);
    expect(good.collections!["orders"]).toMatchObject({ new: { status: "open", version: 1, updatedAt: "$now" } });
    expect(good.collections!["orders"]!.rows!.map((r) => r["id"])).toEqual(["WO-1", "WO-2", "WO-3"]);
    const far = check(orders, { ...file, collections: { orders: { path: "/parts", rows: [] } } });
    expect(far.map((f) => f.where)).toContain("OrderServer.orders");
    expect(texts(check(orders, { scenarios: { a: {} }, collections: { x: { path: "/orders" } } }))).toEqual(["Rows of “x”: No case answers from these rows."]);
  });

  it("knows the fields of a row, and a real server Studio turns on can add rows", async () => {
    const file = withResource(orders, { scenarios: { a: {} } }, "a", resourcesOf(orders, { scenarios: { a: {} } }, "a")[0]!);
    const type = collectionRowType(orders, file, "orders")!;
    expect(columnTypes(orders, type).map((c) => [c.name, c.words, c.optional])).toContainEqual(["note", "a text", true]);
    expect(columnTypes(orders, type).find((c) => c.name === "status")!.choices).toEqual(["open", "hold", "done"]);
    expect(isNumbered(orders, file, "orders")).toBe(false);
    expect(newRowGaps(orders, file, "orders")).toEqual({});
    expect(texts(check(orders, file))).toEqual([]);
    const host = new MockHost({ scenarioFile: file });
    const made = await host.httpRequest({ api: "OrderServer", endpoint: "create", method: "POST", path: "/orders", query: {}, headers: {}, body: { kind: "json", value: { partNo: "P", quantity: 2, note: null } } } as never, new AbortController().signal);
    expect(made.ok && decodeWireValue(made.body, type.ty, orders, "camel").ok).toBe(true);
  });

  it("gives each row a key of its own, and leaves good ones alone", () => {
    expect(ownKeys([{ id: 1 }, { id: 1 }, { id: null }, { id: 7 }], "id").map((r) => r["id"])).toEqual([1, 8, 9, 7]);
    expect(ownKeys([{ id: "a" }, { id: "a" }], "id").map((r) => r["id"])).toEqual(["a", "a-2"]);
    expect(ownKeys([{}, {}], "id").map((r) => r["id"])).toEqual([1, 2]);
  });

  it("checks records, folders, settings, and the scenarios of tests", () => {
    const app = ir("record_store");
    const [name, type] = [...recordFiles(app)][0]!;
    const fits = sampleWireValue(type!.ty as IrTy, app, null) as Record<string, unknown>;
    const first = Object.keys(fits)[0]!;
    const { [first]: _, ...older } = fits;
    // A record from before a field was there is fine, as on the client PC.
    expect(check(app, { scenarios: { a: {} }, records: { [name]: [fits, older] } })).toEqual([]);
    const file: MockScenarioFile = { scenarios: { a: {} }, records: { [name]: [{ ...fits, [first]: { x: 1 } }], other: [] }, folders: { nowhere: {} }, config: { nothing: 1 } };
    expect(check(app, file).map((f) => f.spot)).toEqual([{ kind: "records", name }, { kind: "records", name: "other" }, { kind: "folder", name: "nowhere" }, { kind: "settings" }]);
    const good = fixed(app, file);
    expect(Object.keys(good)).toEqual(["scenarios", "records"]);
    expect(texts(check(orders, { scenarios: { a: {} }, config: { orders_url: 5 } }))).toEqual(["Settings: “orders_url” should be a text."]);
    expect(texts(check(orders, { scenarios: { a: {} } }, [{ name: "Saves", scenario: "b" }, { name: "Opens" }]))).toEqual(["Test “Saves”: It runs with the scenario “b”, which is not there."]);
  });
});
