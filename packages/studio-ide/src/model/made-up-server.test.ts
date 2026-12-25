import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { IrApp } from "@gembarq/ir-types";
import { MockHost, parseScenarioFile, type MockScenarioFile } from "@gembarq/mock-sim";
import { describe, expect, it } from "vitest";
import { answerWords, cellValue, conditionOf, fieldsOf, fileText, hiddenBy, leavesGaps, matchOf, nextRow, READY_SCENARIOS, readyCases, renamed, resourcesOf, rowsIn, rulesOf, targetsOf, whenWords, withCase, withResource, withRules, withScenario, withoutScenario, type Rule, type Target } from "./made-up-server.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../../..");
function ir(name: string): IrApp {
  const raw = readFileSync(path.join(root, "tests/fixtures/ir", `${name}.snap`), "utf8");
  return JSON.parse(raw.slice(raw.indexOf("\n{") + 1)) as IrApp;
}
const mes = ir("mes_station_rest");
const orders = ir("rest_orders");
const mocks = (name: string): MockScenarioFile => JSON.parse(readFileSync(path.join(root, "examples", `${name}.mocks.json`), "utf8")) as MockScenarioFile;
const target = (app: IrApp, key: string): Target => app.apis.flatMap(targetsOf).find((t) => t.key === key)!;
const empty: MockScenarioFile = { scenarios: { happy_path: {} } };
/** Every change has to give a file that Preview takes. */
const valid = (f: MockScenarioFile): MockScenarioFile => {
  const p = parseScenarioFile(fileText(f));
  expect(p).toMatchObject({ ok: true });
  return f;
};

describe("cases of a made-up server (A-72)", () => {
  it("puts a new case in front, and keeps the made-up answer for the other calls", () => {
    const t = target(mes, "Mes.login");
    const bad: Rule = { match: { "body.badge": "BAD*" }, status: 401 };
    const one = valid(withCase(mes, empty, "happy_path", t, bad));
    expect(rulesOf(one, "happy_path", t.key).map((r) => r.status)).toEqual([401, 200]);
    expect(leavesGaps(one, "happy_path", t)).toBe(false);
    // A case for every call needs nothing below it, and hides what is there.
    const down = valid(withCase(mes, empty, "happy_path", t, { fault: "network" }));
    expect(rulesOf(down, "happy_path", t.key)).toHaveLength(1);
    const both = rulesOf(withCase(mes, one, "happy_path", t, { fault: "network" }), "happy_path", t.key);
    expect(both.map((_, i) => hiddenBy(both, i))).toEqual([-1, 0, 0]);
    expect(hiddenBy([{ ...both[0]!, off: true }, both[1]!], 1)).toBe(-1);
    expect(leavesGaps(withRules(empty, "happy_path", t.key, [bad]), "happy_path", t)).toBe(true);
    // Without cases the request is not in the file.
    expect(withRules(one, "happy_path", t.key, []).scenarios["happy_path"]).toEqual({});
  });

  it("every ready-made case makes a valid file for every request", () => {
    for (const app of [mes, orders]) {
      for (const t of app.apis.flatMap(targetsOf)) {
        const ready = readyCases(app, t);
        expect(new Set(ready.map((r) => r.id)).size).toBe(ready.length);
        for (const r of ready) valid(withCase(app, empty, "happy_path", t, r.rule));
      }
    }
    const list = readyCases(orders, target(orders, "OrderServer.orders"));
    expect(rowsIn(list.find((r) => r.id === "many")!.rule.body)!.rows).toHaveLength(60);
    expect(list.find((r) => r.id === "empty")!.rule.body).toMatchObject({ items: [] });
    // Reading a list is not refused for its data.
    expect(list.some((r) => r.id === "422")).toBe(false);
  });

  it("reads and writes conditions in words", () => {
    for (const [value, how, text] of [["A1", "is", "A1"], ["A*", "starts", "A"], ["*A", "ends", "A"], ["*A*", "contains", "A"], ["A*B", "is", "A*B"], ["*", "is", "*"]] as const) {
      const c = conditionOf("body.x", value);
      expect(c).toEqual({ field: "body.x", how, value: text });
      expect(matchOf([c])).toEqual({ "body.x": value });
    }
    // A number stays one as long as nobody changes it.
    expect(matchOf([conditionOf("body.n", 5)], { "body.n": 5 })).toEqual({ "body.n": 5 });
    expect(matchOf([{ field: "body.n", how: "is", value: "6" }], { "body.n": 5 })).toEqual({ "body.n": "6" });
    expect(whenWords({ match: { "body.badge": "BAD*" }, times: 2 })).toBe("When badge starts with “BAD”, only 2 times");
    expect(whenWords({})).toBe("Every call");
    expect(answerWords({ status: 401 })).toBe("401 not signed in");
    expect(answerWords({ status: 200, body: { items: [{ id: 1 }, { id: 2 }], total: 2 } })).toBe("200 it worked, 2 rows");
    expect(fieldsOf(mes, target(mes, "Mes.login"))).toContain("body.badge");
    expect(fieldsOf(orders, target(orders, "OrderServer.orders"))).toEqual(["query.status", "query.q", "query.page", "query.pageSize"]);
    expect(fieldsOf(orders, target(orders, "OrderServer.update"))).toEqual(expect.arrayContaining(["path", "headers.If-Match"]));
  });
});

describe("rows of a made-up server", () => {
  it("keeps the kind of a value that is typed", () => {
    expect(cellValue("12", 5, [5])).toBe(12);
    expect(cellValue("x", 5, [5])).toBe("x");
    expect(cellValue("12", "A", ["A"])).toBe("12");
    expect(cellValue("", null, ["A", null])).toBeNull();
    expect(cellValue("", "A", ["A"])).toBe("");
    expect(cellValue("7", null, [null, 3])).toBe(7);
    expect(cellValue('{"a":1}', { a: 0 }, [])).toEqual({ a: 1 });
  });

  it("adds a row like the last, with the next number", () => {
    expect(nextRow([{ id: "WO-009", part: "P1", n: 3, at: "2026-01-01T08:00:00Z" }, { id: "WO-010", part: "P1", n: 4, at: "2026-01-01T08:00:00Z" }])).toEqual({ id: "WO-011", part: "P1", n: 5, at: "2026-01-01T08:00:00Z" });
    expect(nextRow([{ id: 2 }, { id: 3 }, { id: 1 }])).toEqual({ id: 4 });
  });

  it("finds what looks like a REST resource and lets its rows answer", async () => {
    expect(resourcesOf(mes, mocks("mes_station_rest"), "happy_path")).toEqual([]);
    const [r] = resourcesOf(orders, empty, "happy_path");
    expect(r).toMatchObject({ name: "orders", spec: { path: "/orders", key: "id", answer: { items: "$rows", total: "$total" } } });
    expect(r!.keys).toHaveLength(5);
    const t = target(orders, "OrderServer.create");
    const before = withCase(orders, empty, "happy_path", t, { match: { "body.partNo": "BAD*" }, status: 422 });
    const file = valid(withResource(orders, before, "happy_path", r!));
    expect(rulesOf(file, "happy_path", t.key)).toEqual([{ match: { "body.partNo": "BAD*" }, status: 422 }, { collection: "orders" }]);
    // It works as the running app will use it.
    const host = new MockHost({ scenarioFile: file });
    const call = async (method: string, endpoint: string, value: unknown = null) => {
      const res = await host.httpRequest({ api: "OrderServer", endpoint, method, path: "/orders", query: {}, headers: {}, body: value ? { kind: "json", value } : { kind: "none" } } as never, new AbortController().signal);
      return res.ok ? res.body : null;
    };
    const n = ((await call("GET", "orders")) as { total: number }).total;
    await call("POST", "create", { partNo: "P" });
    expect(await call("GET", "orders")).toMatchObject({ total: n + 1 });
    // Offered once.
    expect(resourcesOf(orders, file, "happy_path")).toEqual([]);
    expect(resourcesOf(orders, mocks("rest_orders"), "normal")).toEqual([]);
  });
});

describe("scenarios", () => {
  it("adds ready-made ones with a free name, renames and removes", () => {
    let file = mocks("mes_station_rest");
    const first = Object.keys(file.scenarios)[0]!;
    for (const k of READY_SCENARIOS) {
      const made = withScenario(mes, file, first, k);
      expect(made.name in file.scenarios).toBe(false);
      file = valid(made.file);
    }
    expect(rulesOf(file, "slow_server", "Mes.login").map((r) => r.latency_ms)).toEqual([3080, 3100]);
    expect(rulesOf(file, "fails_at_first", "Mes.login")[0]).toMatchObject({ status: 503, times: 1 });
    expect(file.scenarios["not_signed_in"]).toMatchObject({ "Mes.*": [{ status: 401 }] });
    expect(withScenario(mes, file, first, "down").name).toBe("server_down_2");
    expect(renamed(file, first, "slow_server")).toBeNull();
    expect(renamed(file, first, " ")).toBeNull();
    expect(Object.keys(renamed(file, first, "all good")!.scenarios)[0]).toBe("all good");
    expect(withoutScenario(file, first).scenarios[first]).toBeUndefined();
  });
});
