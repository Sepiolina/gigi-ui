import { describe, expect, it } from "vitest";
import type { IrApp } from "@gembarq/ir-types";
import { LocalEngineClient } from "../engine/client.js";
import type { RecordedCall } from "../preview/call-detail.js";
import { loadWasm, wasmAvailable } from "../test-utils.js";
import { callMatch, sameServer, withRecorded } from "./connections.js";
import { answerMisfit, startValues, testSpec, testValues, valueProblems } from "./test-request.js";

const URI = "file:///a.gembarq";
const APP = `app "A" version "0.1.0" start Main

type Item = { serial_no: String, qty: Int }

api Mes {
  base_url = "http://mes.local"
  auth = profile("erp")
  timeout = 2s
  json_case = "camel"
  GET item(serial: String, limit: Int?) "/items/{serial}" -> Item
  POST scan(data: Item) "/scans" -> Unit
  GET list(tags as "tag[]": List<String>, header langs as "Accept-Language": List<String>, header trace as "X-Trace": String?) "/items" -> List<Item>
  POST upload(file: File) "/files" multipart -> Unit
}

station Main {
  layout {}
}
`;

async function open() {
  const c = new LocalEngineClient(loadWasm());
  const { view } = await c.open(URI, APP);
  const ir = (JSON.parse((await c.build(URI, "a.gembarq"))!) as { ir: IrApp | null }).ir;
  const api = view.apis[0]!;
  return { api, ir, ep: (n: string) => api.endpoints.find((e) => e.name === n)! };
}

describe("one request by hand (A-52)", () => {
  it.runIf(wasmAvailable)("builds the request the app would send", async () => {
    const { api, ir, ep } = await open();
    const values = testValues(ep("item"));
    if (typeof values === "string") throw new Error(values);
    expect(valueProblems(values, {})).toEqual({ serial: "Fill this in." });
    expect(testSpec(api, ep("item"), values, { serial: "SN/7 ?", limit: "" })).toMatchObject({ method: "GET", path: "/items/SN%2F7%20%3F", query: {}, body: { kind: "none" }, timeoutMs: 2000 });

    const scan = testValues(ep("scan"));
    if (typeof scan === "string") throw new Error(scan);
    const start = startValues(scan, ir, "Mes", "scan");
    expect(JSON.parse(start["data"]!)).toEqual({ serialNo: "serial no 1", qty: 1 });
    expect(testSpec(api, ep("scan"), scan, start).body).toEqual({ kind: "json", value: { serialNo: "serial no 1", qty: 1 } });
    expect(valueProblems(scan, { data: "{" })["data"]).toContain("JSON");
    expect(testValues(ep("upload"))).toContain("files");

    const list = testValues(ep("list"));
    if (typeof list === "string") throw new Error(list);
    expect(valueProblems(list, {})).toEqual({});
    expect(testSpec(api, ep("list"), list, { tags: "a, b", langs: "en,th", trace: "" })).toMatchObject({ query: { "tag[]": ["a", "b"] }, headers: { "Accept-Language": "en,th" } });
  });

  it.runIf(wasmAvailable)("says when the app could not read the answer", async () => {
    const { ir } = await open();
    const ok = (body: unknown) => ({ ok: true as const, status: 200, headers: {}, body });
    expect(answerMisfit(ok({ serialNo: "A", qty: 1 }), ir, "Mes", "item")).toBeNull();
    expect(answerMisfit(ok({ serialNo: "A", qty: "many" }), ir, "Mes", "item")).toContain("qty");
    expect(answerMisfit(ok({}), null, "Mes", "item")).toBeNull();
  });

  it("tells servers apart by scheme, host and port", () => {
    expect(sameServer("http://a.local/x", "http://A.local:80/y")).toBe(true);
    for (const b of ["http://b.local", "https://a.local", "http://a.local:81", "nonsense"]) expect(sameServer("http://a.local", b)).toBe(false);
  });
});

describe("keeping a real answer (A-52)", () => {
  const call: RecordedCall = { key: "Mes.item", method: "GET", path: "/items/SN-7", query: { limit: "2" }, body: null, rule: { status: 200, body: { a: 1 } } };
  const rules = (t: string | null, sc = "happy_path") => (JSON.parse(t!) as { scenarios: Record<string, Record<string, unknown[]>> }).scenarios[sc]!["Mes.item"];

  it("answers only the same request, before the general answer", () => {
    const match = callMatch(call, "/items/{serial}");
    expect(match).toEqual({ path: "/items/SN-7", "query.limit": "2" });
    const old = JSON.stringify({ scenarios: { happy_path: { "Mes.item": [{ status: 200, body: "any" }] } } });
    const once = withRecorded(old, "happy_path", call, match);
    expect(rules(once)).toEqual([{ match, status: 200, body: { a: 1 } }, { status: 200, body: "any" }]);
    // Again: replaced, not added.
    expect(rules(withRecorded(once!, "happy_path", { ...call, rule: { status: 404, body: "no" } }, match))).toEqual([{ match, status: 404, body: "no" }, { status: 200, body: "any" }]);
  });

  it("replaces the general answer and keeps the ones for certain requests", () => {
    const old = JSON.stringify({ scenarios: { happy_path: { "Mes.item": [{ status: 500 }, { match: { path: "/items/X" }, status: 404 }] } } });
    expect(rules(withRecorded(old, "happy_path", call, {}))).toEqual([{ match: { path: "/items/X" }, status: 404 }, { status: 200, body: { a: 1 } }]);
    expect(rules(withRecorded("", "happy_path", call, {}))).toEqual([{ status: 200, body: { a: 1 } }]);
    expect(withRecorded("{ broken", "happy_path", call, {})).toBeNull();
  });
});
