import { describe, expect, it } from "vitest";
import type { IrApp } from "@gembarq/ir-types";
import type { EditCommand } from "@gembarq/ir-types/edit";
import { parseScenarioFile } from "@gembarq/mock-sim";
import { decodeWireValue } from "@gembarq/runtime-core";
import { LocalEngineClient } from "../engine/client.js";
import { loadWasm, readRepoFile, wasmAvailable } from "../test-utils.js";
import {
  addressProblem, formWait, longestWait, nameFromPath, newRequest, newServer, pcSetup, planRequest, requestForm, requestProblems,
  serverCommand, serverForm, serverProblems, valueTypes, waitOf, waitWords, withMockAnswer, type RequestForm,
} from "./connections.js";
import { detectCase, knownTypes, parseSample, singular, snakeName, takenNames, typesFor } from "./sample-types.js";

const URI = "file:///a.gembarq";
const exampleSource = (name: string): string => readRepoFile(`examples/${name}.gembarq`);
const EMPTY = 'app "A" version "0.1.0" start Main\n\nstation Main {\n  layout {}\n}\n';

async function open(text: string) {
  const c = new LocalEngineClient(loadWasm());
  let snap = await c.open(URI, text);
  return {
    get view() { return snap.view; },
    get api() { return snap.view.apis[0]!; },
    get problems() { return snap.diagnostics.map((d) => `${d.code}: ${d.message}`); },
    async run(cmd: EditCommand | null) {
      if (!cmd) throw new Error("no command");
      const res = await c.applyCommand(URI, snap.version, cmd);
      if (!("snapshot" in res)) throw new Error(res.message);
      snap = res.snapshot;
      return c.textOf(URI)!;
    },
    async ir(): Promise<IrApp> {
      return (JSON.parse((await c.build(URI, "a.gembarq"))!) as { ir: IrApp }).ir;
    },
  };
}

const types = (v: unknown, name = "Item", known = new Map()) => typesFor(v, name, detectCase([v]), new Set(["List", "String"]), known);

describe("sample answer → types", () => {
  it("reads names, numbers, times and nested lists", () => {
    const t = types({ serialNo: "SN1", qty: 2, weight: 1.5, ok: true, madeAt: "2026-01-02T03:04:05Z", parts: [{ partNo: "A", note: null }, { partNo: "B", torque: 3 }, { partNo: "C", torque: 3.5 }] });
    expect(t.decls).toEqual([
      "type Part = { part_no: String, note: String?, torque: Float? }",
      "type Item = { serial_no: String, qty: Int, weight: Float, ok: Bool, made_at: Timestamp, parts: List<Part> }",
    ]);
    expect(t.typeSrc).toBe("Item");
    expect(t.notes).toEqual(["“note” is empty in the sample, so Studio guesses it is text."]);
  });

  it("names one item of a list and keeps odd names with `as`", () => {
    const t = types([{ LotID: 1, PartNo: 2, Name: "x", "2nd": true }], "Lots");
    expect(t.typeSrc).toBe("List<Lot>");
    expect(t.decls).toEqual(['type Lot = { lot_id as "LotID": Int, part_no: Int, name: String, n_2nd as "2nd": Bool }']);
  });

  it("uses a type that fits again and avoids names that are taken", () => {
    const known = new Map([["Old", [{ name: "id", ty: "Int" }]]]);
    expect(types({ id: 1 }, "Item", known)).toMatchObject({ typeSrc: "Old", decls: [] });
    const t = typesFor({ list: { a: 1 }, other: { a: 2 } }, "Item", null, new Set(["List"]), new Map());
    expect(t.decls).toEqual(["type ItemList = { a: Int }", "type Item = { list: ItemList, other: ItemList }"]);
  });

  it("keeps raw JSON where values do not share a type", () => {
    const t = types({ v: [1, "a"], e: {} });
    expect(t.decls).toEqual(["type Item = { v: List<Json>, e: Json }"]);
    expect(t.notes).toHaveLength(2);
  });

  it("spells names the way the server does", () => {
    expect([detectCase([{ aB: 1 }]), detectCase([{ AB: 1, PartNo: 1 }]), detectCase([{ "a-b": 1 }]), detectCase([{ a_b: 1, id: 1 }])]).toEqual(["camel", "pascal", "kebab", null]);
    expect([snakeName("HTTPStatus"), snakeName("Größe"), snakeName("%"), singular("entries"), singular("status"), singular("boxes")]).toEqual(["http_status", "gro_e", "field", "entry", "status", "box"]);
  });

  it("says what is wrong with pasted text", () => {
    expect(parseSample('{\n "a": 1,\n b }')).toEqual({ ok: false, message: "This is not JSON: check line 3." });
    expect(parseSample('{ "a": 1')).toMatchObject({ ok: false, message: expect.stringContaining("not complete") });
    expect(parseSample("{ “a”: 1 }")).toMatchObject({ ok: false, message: expect.stringContaining("curly quotes") });
  });
});

describe("waiting", () => {
  it.runIf(wasmAvailable)("adds every try and the pauses between them", async () => {
    expect(longestWait(5000, { max: 2, backoffMs: 250 })).toBe(15_750);
    expect(waitWords(15_750)).toBe("15.8 seconds");
    expect(waitWords(300_000)).toBe("5 minutes");
    const { api } = await open(exampleSource("mes_station_rest"));
    const of = (n: string) => waitOf(api, api.endpoints.find((e) => e.name === n));
    // Sending is not repeated, and `scan` has its own limit.
    expect([waitOf(api), of("items"), of("login"), of("scan")]).toEqual([15_750, 15_750, 5000, 8000]);
  });
});

describe("connection form", () => {
  it.runIf(wasmAvailable)("writes a new server that compiles, with an address each PC can change", async () => {
    const d = await open(EMPTY);
    const f = { ...newServer(d.view), name: "Erp", address: "http://erp.local:8080/", profile: "erp" };
    expect(serverProblems(f, d.view)).toEqual({});
    expect(formWait(f)).toBe(15_750);
    const text = await d.run(serverCommand(f, d.view));
    expect(text).toContain('config {\n  erp_url: String = "http://erp.local:8080"\n}');
    expect(text).toContain('api Erp {\n  base_url = config.erp_url\n  auth = profile("erp")\n  timeout = 5s\n  retry = { max: 2, backoff: 250ms }\n}');
    expect(d.problems).toEqual([]);
    expect(serverForm(d.view, d.api)).toEqual({ ...f, address: "http://erp.local:8080" });
    expect(pcSetup(d.view, d.api)).toBe('[config]\nerp_url = "http://erp.local:8080"\n\n[profiles.erp]\nheaders = { "X-Api-Key" = "env:GEMBARQ_ERP_KEY" }\n# A token instead:\n# bearer = "env:GEMBARQ_ERP_TOKEN"\n# A user name and password instead:\n# basic = { user = "station-7", password = "env:GEMBARQ_ERP_PASSWORD" }');
  });

  it.runIf(wasmAvailable)("changes only what the author changed", async () => {
    const d = await open(exampleSource("mes_station_rest"));
    const f = serverForm(d.view, d.api);
    expect(serverCommand(f, d.view, d.api)).toBeNull();
    const text = await d.run(serverCommand({ ...f, address: "http://mes.local", retries: "0" }, d.view, d.api));
    expect(text).toContain('mes_base_url: String = "http://mes.local"');
    expect(text).not.toContain("retry =");
    expect(text).toContain("timeout = 5s");
    const fixed = await d.run(serverCommand({ ...serverForm(d.view, d.api), perPc: false }, d.view, d.api));
    expect(fixed).toContain('  base_url = "http://mes.local"');
  });

  it.runIf(wasmAvailable)("explains what to fix", async () => {
    const { view } = await open(exampleSource("mes_station_rest"));
    expect(serverProblems({ ...newServer(view), name: "Mes", timeout: "0", retries: "99" }, view)).toEqual({
      name: "“Mes” is already used in this app. Pick another name.",
      timeout: "Type a number of seconds from 0.1 to 600.",
      retries: "Type 10 or less.",
    });
    expect(addressProblem("erp.local", true)).toContain("http://");
    expect(addressProblem("http://me:secret@erp.local", true)).toContain("Sign-in is set on each PC");
    expect(addressProblem("", false)).not.toBeNull();
  });
});

describe("request form", () => {
  const sample = { serialNo: "SN1", parts: [{ partNo: "A" }], check: { okAt: null } };
  const form = (over: Partial<RequestForm>): RequestForm => ({ ...newRequest(), name: "get_item", path: "/items/{serial}", answer: { kind: "sample", text: JSON.stringify(sample) }, ...over });

  it.runIf(wasmAvailable)("writes a request, its types and the spelling, and the sample decodes", async () => {
    const d = await open(EMPTY);
    await d.run(serverCommand({ ...newServer(d.view), name: "Erp", address: "http://erp.local" }, d.view));
    const f = form({ query: [{ name: "limit", type: "Int", optional: true }] });
    expect(requestProblems(f, d.api)).toEqual({});
    const plan = planRequest(f, d.view, d.api);
    const text = await d.run(plan.command);
    expect(text).toContain("type Part = { part_no: String }\ntype Check = { ok_at: String? }\ntype Item = { serial_no: String, parts: List<Part>, check: Check }\n");
    expect(text).toContain('  json_case = "camel"\n\n  GET get_item(serial: String, limit: Int?) "/items/{serial}" -> Item\n');
    expect(d.problems).toEqual([]);
    const ir = await d.ir();
    const ep = ir.apis[0]!.endpoints[0]!;
    expect(decodeWireValue(sample, ep.response, ir, ir.apis[0]!.json_case)).toMatchObject({ ok: true, value: { serial_no: "SN1" } });
  });

  it.runIf(wasmAvailable)("writes the body it sends and names the types apart from the app's own", async () => {
    const d = await open(exampleSource("mes_station_rest"));
    const f = form({ name: "print_label", method: "POST", path: "/labels", twice: true, body: { kind: "sample", text: '{ "copies": 1, "line_id": "L1" }' }, answer: { kind: "none" } });
    const text = await d.run(planRequest(f, d.view, d.api).command);
    // This api writes camelCase; the odd one keeps its spelling when it is sent.
    expect(text).toContain('type PrintLabelRequest = { copies: Int, line_id_value as "line_id": String }');
    expect(text).toContain('  POST print_label(data: PrintLabelRequest) "/labels" -> Unit { idempotent = true }');
    expect(d.problems).toEqual([]);
  });

  it.runIf(wasmAvailable)("changes a request without touching the rest", async () => {
    for (const example of ["mes_station_rest", "rest_orders"]) {
      const before = exampleSource(example);
      for (const ep of (await open(before)).api.endpoints) {
        const again = await open(before);
        const f = requestForm(ep)!;
        expect(requestProblems(f, again.api, ep.name)).toEqual({});
        expect((await again.run(planRequest(f, again.view, again.api, ep).command)).replace(/\s+/g, " ")).toBe(before.replace(/\s+/g, " "));
      }
    }
    const d = await open(exampleSource("mes_station_rest"));
    const scan = d.api.endpoints.find((e) => e.name === "scan")!;
    const text = await d.run(planRequest({ ...requestForm(scan)!, path: "/v2/scans" }, d.view, d.api, scan).command);
    expect(text).toContain('POST scan(req: ScanRequest) "/v2/scans" -> ScanResult { timeout = 8s }');
  });

  it.runIf(wasmAvailable)("explains what to fix", async () => {
    const { api } = await open(exampleSource("mes_station_rest"));
    expect(requestProblems(form({ name: "login", path: "items?x=1", answer: { kind: "sample", text: "" } }), api)).toEqual({
      name: "“login” is already used in this connection. Pick another name.",
      path: "Start with /. The server's address goes in front of it.",
    });
    // Nothing pasted means nothing in a new request; one in use has to say so itself.
    expect(requestProblems(form({ answer: { kind: "sample", text: "" } }), api, "scan")).toEqual({ answer: "Paste an example, or choose Nothing." });
    expect(requestProblems(form({ path: "/a/{b c}" }), api).path).toContain("spaces");
    expect(requestProblems(form({ path: "/a/{}" }), api).path).toContain("{name}");
    const one = (name: string) => [{ name, type: "Int", optional: false }];
    expect(requestProblems(form({ query: [...one("page"), ...one("page")] }), api).query).toContain("there twice");
    expect(requestProblems(form({ query: one("") }), api).query).toContain("name the server uses");
    expect(requestProblems(form({ headers: one("If Match") }), api).headers).toContain("If-Match");
    expect(requestProblems(form({ headers: one("authorization") }), api).headers).toContain("sign-in");
    expect(requestProblems(form({ headers: [...one("X-Line"), ...one("x-line")] }), api).headers).toContain("there twice");
  });

  it.runIf(wasmAvailable)("takes the server's names as they are, after ? and in headers, also next to a body (A-64)", async () => {
    const d = await open(`${EMPTY}\nenum Status { Open, OnHold = "on-hold" }\n`);
    await d.run(serverCommand({ ...newServer(d.view), name: "Erp", address: "http://erp.local" }, d.view));
    expect(valueTypes(d.view).map((t) => t.src)).toEqual(["String", "Int", "Float", "Bool", "Status", "List<String>", "List<Int>", "List<Status>"]);
    const list = form({ name: "items", path: "/items", query: [{ name: "page[size]", type: "Int", optional: true }, { name: "status", type: "List<Status>", optional: false }, { name: "type", type: "String", optional: true }], headers: [{ name: "Accept-Language", type: "String", optional: true }], answer: { kind: "none" } });
    expect(requestProblems(list, d.api)).toEqual({});
    expect((await d.run(planRequest(list, d.view, d.api).command)).replace(/\s+/g, " ")).toContain(
      'GET items( page_size as "page[size]": Int?, status: List<Status>, type_value as "type": String?, header accept_language as "Accept-Language": String? ) "/items" -> Unit',
    );
    const change = form({ name: "update", method: "PATCH", path: "/items/{data}", leaveOut: true, query: [{ name: "dryRun", type: "Bool", optional: true }], headers: [{ name: "If-Match", type: "Int", optional: false }], body: { kind: "sample", text: '{ "note": "x", "qty": 1 }' }, answer: { kind: "none" } });
    const text = await d.run(planRequest(change, d.view, d.api).command);
    // Every field of a change can be left out.
    expect(text).toContain("type UpdateRequest = { note: String?, qty: Int? }");
    expect(text.replace(/\s+/g, " ")).toContain('PATCH update( data: String, query dryRun: Bool?, header if_match as "If-Match": Int, data_2: UpdateRequest ) "/items/{data}" -> Unit { omit_none = true }');
    expect(d.problems.filter((p) => p.startsWith("E"))).toEqual([]);

    // Another name on the server leaves the calls of the app alone.
    const was = d.api.endpoints.find((e) => e.name === "items")!;
    const f = requestForm(was)!;
    f.query[0]!.name = "per_page";
    f.headers = [];
    expect((await d.run(planRequest(f, d.view, d.api, was).command)).replace(/\s+/g, " ")).toContain('GET items(page_size as "per_page": Int?, status: List<Status>, type_value as "type": String?) "/items"');
    // Without its body, the setting that is about the body goes too.
    const ch = d.api.endpoints.find((e) => e.name === "update")!;
    expect(await d.run(planRequest({ ...requestForm(ch)!, body: { kind: "none" }, leaveOut: false }, d.view, d.api, ch).command)).not.toContain("omit_none");
  });

  it.runIf(wasmAvailable)("reads and writes the text of an answer that says whether it worked (A-82)", async () => {
    const d = await open(`${EMPTY}\ntype Saved = { id: Int?, return_message: String? }\n`);
    await d.run(serverCommand({ ...newServer(d.view), name: "Erp", address: "http://erp.local" }, d.view));
    const save = form({ name: "save", method: "POST", path: "/save", body: { kind: "none" }, answer: { kind: "type", src: "Saved" }, okWhen: { field: "return_message", text: 'save "success"' } });
    expect((await d.run(planRequest(save, d.view, d.api).command)).replace(/\s+/g, " ")).toContain('ok_when = { field: "return_message", text: "save \\"success\\"" }');
    expect(d.problems.filter((p) => p.startsWith("E"))).toEqual([]);
    const ep = d.api.endpoints[0]!;
    const f = requestForm(ep)!;
    expect(f.okWhen).toEqual({ field: "return_message", text: 'save "success"' });
    expect((await d.run(planRequest({ ...f, okWhen: { field: "return_message", text: "" } }, d.view, d.api, ep).command)).match(/ok_when/g)).toHaveLength(1);
    expect(await d.run(planRequest({ ...f, okWhen: null }, d.view, d.api, d.api.endpoints[0]!).command)).not.toContain("ok_when");
  });

  it("suggests a name from the path", () => {
    expect([nameFromPath("/items/{serial}", "GET"), nameFromPath("/work-orders", "GET"), nameFromPath("/labels", "POST"), nameFromPath("/", "GET"), nameFromPath("/events", "GET")]).toEqual(["item", "work_orders", "send_label", "", "get_events"]);
  });
});

describe("mock answer from the sample", () => {
  it("starts a file, replaces the plain answer and keeps the rest", () => {
    const first = withMockAnswer(null, "Erp.item", { id: 1 })!;
    expect(JSON.parse(first)).toEqual({ scenarios: { happy_path: { "Erp.item": [{ status: 200, body: { id: 1 } }] } } });
    const file = JSON.stringify({ config: { a: 1 }, scenarios: { ok: { "Erp.item": [{ match: { "path.id": "9" }, status: 404 }, { latency_ms: 50, body: 1 }] }, down: { "*": [{ fault: "network" }] } } });
    const next = withMockAnswer(file, "Erp.item", { id: 2 })!;
    expect(JSON.parse(next)).toEqual({ config: { a: 1 }, scenarios: { ok: { "Erp.item": [{ match: { "path.id": "9" }, status: 404 }, { latency_ms: 50, status: 200, body: { id: 2 } }] }, down: { "*": [{ fault: "network" }] } } });
    expect(parseScenarioFile(next).ok).toBe(true);
    expect(withMockAnswer("{ nope", "Erp.item", 1)).toBeNull();
  });

  it.runIf(wasmAvailable)("finds the app's own types", async () => {
    const { view } = await open(exampleSource("mes_station_rest"));
    expect(knownTypes(view).get("ScanRequest")).toEqual([{ name: "serial", ty: "String" }, { name: "operator_id", ty: "String" }, { name: "line_id", ty: "String" }]);
    expect(takenNames(view).has("Login")).toBe(true);
  });
});
