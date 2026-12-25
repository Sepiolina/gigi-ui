import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IrApp, IrTy } from "@gembarq/ir-types";
import type { MockScenarioFile } from "@gembarq/mock-sim";
import { describe, expect, it } from "vitest";
import { fieldsIn, shapeOf } from "./data-form.js";
import { targetsOf } from "./made-up-server.js";
import { moodsOf, reasonsOf, serverSwitch, switchedCount, switchRules, withServerSwitch, withSwitch } from "./switches.js";
import { tryFields, tryRequest, trySpec, tryStart, type TryField } from "./try-request.js";

const load = (name: string): IrApp => {
  const raw = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), `../../../../tests/fixtures/ir/${name}.snap`), "utf8");
  return JSON.parse(raw.slice(raw.indexOf("\n{") + 1)) as IrApp;
};
const ir = load("rest_orders");
const api = ir.apis[0]!;
const target = (name: string, app = ir) => app.apis.flatMap(targetsOf).find((t) => t.endpoint!.name === name)!;

describe("switches of the made-up servers (A-74)", () => {
  it("offers only what a request can do", () => {
    expect(moodsOf(ir, target("orders"))).toEqual(["works", "empty", "no", "slow", "off"]);
    expect(moodsOf(ir, target("remove"))).toEqual(["works", "no", "slow", "off"]);
    expect(reasonsOf(ir, target("orders"))[0]).toEqual({ status: 500, label: "Server problem" });
    expect(reasonsOf(ir, target("orders")).map((r) => r.status)).not.toContain(409);
    expect(reasonsOf(ir, target("create")).map((r) => r.status)).toContain(409);
  });

  it("gives every mood of every request of every example an answer", () => {
    for (const name of ["alerts", "mes_station_rest", "report_reader", "rest_orders", "tool_batch_processor", "work_instructions"]) {
      const app = load(name);
      for (const t of app.apis.flatMap(targetsOf)) {
        for (const mood of moodsOf(app, t)) if (mood !== "works") expect(switchRules(app, { [t.key]: { mood } })[t.key], `${t.key} ${mood}`).toBeTruthy();
        if (moodsOf(app, t).includes("no")) for (const { status } of reasonsOf(app, t)) expect(switchRules(app, { [t.key]: { mood: "no", status } })[t.key]).toMatchObject({ status });
      }
    }
  });

  it("sets one request or the whole server, and forgets requests that are gone", () => {
    const one = withSwitch({}, `${api.name}.orders`, { mood: "empty" });
    expect(serverSwitch(ir, one, api.name)).toBe("mixed");
    const all = withServerSwitch(ir, one, api.name, { mood: "off" });
    expect(serverSwitch(ir, all, api.name)).toEqual({ mood: "off" });
    expect(switchedCount(ir, all)).toBe(api.endpoints.length);
    expect(serverSwitch(ir, withServerSwitch(ir, all, api.name, null), api.name)).toBeNull();
    expect(switchRules(ir, { "Old.gone": { mood: "off" } })).toEqual({});
  });
});

describe("data as a form (A-74)", () => {
  const ty: IrTy = target("orders").endpoint!.response;
  it("takes the shape from the data first, then from the app", () => {
    expect(shapeOf({ a: 1 }, null, null)).toBe("fields");
    expect(shapeOf([{ a: 1 }], null, null)).toBe("rows");
    expect(shapeOf(["a", 2], null, null)).toBe("list");
    expect(shapeOf([[1], "a"], null, null)).toBe("text");
    expect(shapeOf("two\nlines", null, null)).toBe("text");
    expect(shapeOf(undefined, null, null)).toBe("text");
    expect(shapeOf(undefined, ir, { ty, jsonCase: api.json_case })).toBe("fields");
    expect(shapeOf([], ir, { ty: { k: "list", of: { k: "string" } } as IrTy, jsonCase: null })).toBe("list");
  });

  it("has the fields of the app, then what else is in the data", () => {
    const type = { ty: target("order").endpoint!.response, jsonCase: api.json_case };
    const fields = fieldsIn({ id: "WO-1", colour: "red" }, ir, type);
    expect(fields[0]).toMatchObject({ name: "id", value: "WO-1", unused: false, inside: false });
    expect(fields.at(-1)).toMatchObject({ name: "colour", value: "red", unused: true });
    expect(fields.map((f) => f.name)).toContain("partNo");
  });
});

describe("trying a request (A-74)", () => {
  const rows = [{ id: "WO-7", partNo: "P", quantity: 1, status: "open", note: null, version: 3, updatedAt: "2026-01-01T00:00:00Z" }];
  const file: MockScenarioFile = { scenarios: { normal: { [`${api.name}.*`]: [{ collection: "orders", latency_ms: 200 }] } }, collections: { orders: { path: "/orders", rows, answer: { items: "$rows", total: "$total" } } } } as MockScenarioFile;
  const go = async (name: string, change: object = {}, switches = {}) => {
    const t = target(name);
    const spec = trySpec(ir, t, { ...tryStart(ir, file, t), ...change });
    if (typeof spec === "string") throw new Error(spec);
    return tryRequest(ir, file, "normal", switchRules(ir, switches), t, spec);
  };

  it("starts with a row that is there, and tells how long it takes", async () => {
    const got = await go("order");
    expect(got.call).toMatchObject({ method: "GET", path: "/orders/WO-7", status: 200, rule: { index: 0 } });
    expect(got.ms).toBe(200);
    expect(got.misfits).toEqual([]);
  });

  it("changes nothing for the next try", async () => {
    expect((await go("remove")).call.status).toBeLessThan(300);
    expect((await go("order")).call.status).toBe(200);
  });

  it("does what the switches say", async () => {
    const got = await go("order", {}, { [`${api.name}.order`]: { mood: "no", status: 404 } });
    expect(got.call).toMatchObject({ status: 404, switched: true });
    expect((await go("order", {}, { [`${api.name}.order`]: { mood: "slow" } })).call.status).toBe("timeout");
  });

  it("says in words what is wrong with a value, and what cannot be tried", () => {
    const t = target("orders");
    const page = (tryFields(t) as readonly TryField[]).find((f) => f.name === "page")!;
    expect(page.kind).toBe("query");
    expect(trySpec(ir, t, { ...tryStart(ir, file, t), page: "x" })).toBe("“page” should be a whole number.");
    const tools = load("tool_batch_processor");
    expect(typeof tryFields(tools.apis.flatMap(targetsOf)[0]!)).toBe("string");
  });
});
