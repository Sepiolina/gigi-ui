import { describe, expect, it } from "vitest";
import { LocalEngineClient } from "../engine/client.js";
import { loadWasm, wasmAvailable } from "../test-utils.js";
import { alreadyThere, parseOpenApi, pathPrefix, planImport, type ApiDescription } from "./openapi.js";

const URI = "file:///a.gembarq";
const APP = `app "A" version "0.1.0" start Main

config {
  mes_url: String = "http://mes.local:8080"
}

api Mes {
  base_url = config.mes_url
}

station Main {
  layout {}
}
`;

const ok = { "200": { description: "ok" } };
const answers = (schema: unknown) => ({ "200": { content: { "application/json; charset=utf-8": { schema } } } });
const doc = (paths: unknown, schemas: unknown = {}, more: object = {}): string => JSON.stringify({ openapi: "3.0.1", info: { title: "MES" }, paths, components: { schemas }, ...more });

function read(text: string): ApiDescription {
  const r = parseOpenApi(text);
  if (!r.ok) throw new Error(r.message);
  return r.api;
}

/** Imports every request that can be, and returns the app's text and problems. */
async function importAll(text: string, source = APP) {
  const d = read(text);
  const c = new LocalEngineClient(loadWasm());
  let snap = await c.open(URI, source);
  const api = snap.view.apis[0]!;
  for (const cmd of planImport(d.operations.filter((o) => !o.cannot), snap.view, api, pathPrefix(d.base, snap.view, api))) {
    const res = await c.applyCommand(URI, snap.version, { ...cmd, api: snap.view.apis[0]!.node });
    if (!("snapshot" in res)) throw new Error(res.message);
    snap = res.snapshot;
  }
  return { text: c.textOf(URI)!, problems: snap.diagnostics.filter((x) => x.severity === "error").map((x) => `${x.code}: ${x.message}`), view: snap.view };
}

describe("OpenAPI file → requests", () => {
  it.runIf(wasmAvailable)("writes requests and types that compile", async () => {
    const out = await importAll(
      doc(
        {
          "/items/{item-id}": {
            parameters: [{ name: "item-id", in: "path", required: true, schema: { type: "integer" } }],
            get: { operationId: "Items_GetById", responses: answers({ $ref: "#/components/schemas/Acme.WorkItem" }) },
            put: { requestBody: { content: { "application/json": { schema: { $ref: "#/components/schemas/Acme.WorkItem" } } } }, responses: ok },
          },
          "/items": {
            get: {
              parameters: [{ name: "pageSize", in: "query", schema: { type: "integer" } }, { name: "line", in: "query", required: true, schema: { type: "string" } }, { name: "Authorization", in: "header", required: true, schema: { type: "string" } }],
              responses: answers({ type: "array", items: { $ref: "#/components/schemas/Acme.WorkItem" } }),
            },
            post: {
              parameters: [{ name: "dryRun", in: "query", schema: { type: "boolean" } }],
              requestBody: { content: { "application/json": { schema: { type: "object", required: ["serialNo"], properties: { serialNo: { type: "string" } } } } } },
              responses: { "201": { content: { "application/json": { schema: { type: "object", additionalProperties: { type: "number" } } } } } },
            },
          },
        },
        {
          "Acme.WorkItem": {
            type: "object",
            required: ["serialNo", "steps"],
            properties: { serialNo: { type: "string" }, madeAt: { type: "string", format: "date-time" }, status: { type: "string", enum: ["ok", "ng"] }, steps: { type: "array", items: { $ref: "#/components/schemas/Step" } } },
          },
          Step: { allOf: [{ $ref: "#/components/schemas/Base" }, { type: "object", required: ["torque"], properties: { torque: { type: "number", nullable: true } } }] },
          Base: { type: "object", required: ["stepNo"], properties: { stepNo: { type: "integer" } } },
        },
        { servers: [{ url: "https://mes.example.com/api/v1/" }] },
      ),
    );
    expect(out.problems).toEqual([]);
    expect(out.text).toContain("type Step = { step_no: Int, torque: Float? }");
    expect(out.text).toContain("type WorkItem = { serial_no: String, made_at: Timestamp?, status: String?, steps: List<Step> }");
    expect(out.text).toContain('json_case = "camel"');
    expect(out.text).toContain('GET items_get_by_id(item_id: Int) "/api/v1/items/{item_id}" -> WorkItem');
    expect(out.text).toContain('"/api/v1/items" -> List<WorkItem>');
    expect(out.text).toContain("pageSize: Int?, line: String");
    expect(out.text.replace(/\s+/g, "")).toContain('"/api/v1/items"->Map<String,Float>');
    // The description names another server: only its path is used.
    expect(out.text).not.toContain("example.com");
    expect(out.text.match(/type WorkItem =/g)).toHaveLength(1);
  });

  it.runIf(wasmAvailable)("reads Swagger 2.0", async () => {
    const out = await importAll(
      JSON.stringify({
        swagger: "2.0", host: "x", basePath: "/api", info: {},
        paths: { "/lots/{lot}": { get: { parameters: [{ name: "lot", in: "path", type: "integer", required: true }], responses: { "200": { schema: { $ref: "#/definitions/Lot" } } } }, post: { parameters: [{ name: "lot", in: "path", type: "integer", required: true }, { name: "b", in: "body", schema: { $ref: "#/definitions/Lot" } }], responses: { "204": {} } } } },
        definitions: { Lot: { type: "object", required: ["id"], properties: { id: { type: "integer" } } } },
      }),
    );
    expect(out.problems).toEqual([]);
    expect(out.text).toContain('GET lot(lot: Int) "/api/lots/{lot}" -> Lot');
    expect(out.text).toContain('POST send_lot(lot: Int, data: Lot) "/api/lots/{lot}" -> Unit');
  });

  it.runIf(wasmAvailable)("keeps types that contain themselves, or live in another file, as raw JSON", async () => {
    const out = await importAll(
      doc(
        { "/tree": { get: { responses: answers({ $ref: "#/components/schemas/Node" }) } }, "/far": { get: { responses: answers({ $ref: "https://evil.example/x.json#/Y" }) } }, "/proto": { get: { responses: answers({ $ref: "#/constructor/prototype" }) } } },
        { Node: { type: "object", required: ["name", "children"], properties: { name: { type: "string" }, children: { type: "array", items: { $ref: "#/components/schemas/Node" } } } } },
      ),
    );
    expect(out.problems).toEqual([]);
    expect(out.text).toContain("type Node = { name: String, children: List<Json> }");
    expect(out.text).toContain('GET far() "/far" -> Json');
  });

  it("says what an app can't do", () => {
    const d = read(
      doc({
        "/files": { post: { requestBody: { content: { "application/pdf": {} } }, responses: ok } },
        "/a": { get: { parameters: [{ name: "filter", in: "query", required: true, schema: { type: "object" } }], responses: ok } },
        "/b": { get: { parameters: [{ name: "more", in: "query", schema: { type: "object" } }], responses: ok } },
        "/c": { get: { responses: { "200": { content: { "text/csv": {} } } } } },
        '/d" -> Unit }': { get: { responses: ok } },
      }),
    );
    expect(d.operations.map((o) => o.cannot)).toEqual(["It sends something other than JSON or a form.", "It needs “filter”, which an app can't send.", null, "It does not answer with JSON.", "Its path is written in a way Studio can't read."]);
    expect(d.operations[2]!.notes).toEqual(["“more” is left out: an app can't send it."]);
  });

  it.runIf(wasmAvailable)("keeps the server's own names, lists and web forms (A-64)", async () => {
    const q = (name: string, schema: object, more = {}) => ({ name, in: "query", schema, ...more });
    const text = { type: "string" };
    const web = (type: string, properties: object, required: string[]) => ({ requestBody: { content: { [type]: { schema: { type: "object", required, properties } } } }, responses: ok });
    const out = await importAll(
      doc({
        "/lots": {
          get: { parameters: [q("page[size]", { type: "integer" }), q("status", { type: "array", items: text }), q("type", text, { required: true }), { name: "Accept-Language", in: "header", schema: text }], responses: ok },
          patch: { parameters: [{ name: "If-Match", in: "header", required: true, schema: text }], requestBody: { content: { "application/json": { schema: { type: "object", properties: { note: text } } } } }, responses: ok },
        },
        "/login": { post: web("application/x-www-form-urlencoded", { user: text, password: text }, ["user", "password"]) },
        "/files": { post: web("multipart/form-data", { file: { type: "string", format: "binary" }, more: { type: "array", items: { type: "string", format: "binary" } }, "lot-no": text }, ["file"]) },
      }),
    );
    expect(out.problems).toEqual([]);
    const flat = out.text.replace(/\s+/g, " ");
    expect(flat).toContain('GET lots( page_size as "page[size]": Int?, status: List<String>?, type_value as "type": String, header accept_language as "Accept-Language": String? ) "/lots"');
    expect(flat).toContain('header if_match as "If-Match": String, data: ChangeLotRequest) "/lots" -> Unit { omit_none = true }');
    expect(flat).toContain('POST send_login(data: SendLoginRequest) "/login" form -> Unit');
    expect(flat).toContain('POST send_file(part file: File, part more: List<File>?, part lot_no as "lot-no": String?) "/files" multipart -> Unit');

    const old = await importAll(JSON.stringify({ swagger: "2.0", info: {}, paths: { "/f": { post: { parameters: [{ name: "doc", in: "formData", type: "file", required: true }, { name: "note", in: "formData", type: "string" }], responses: ok } } } }));
    expect(old.problems).toEqual([]);
    expect(old.text).toContain('POST send_f(part doc: File, part note: String?) "/f" multipart -> Unit');
  });

  it.runIf(wasmAvailable)("does not let names in the file write code", async () => {
    const out = await importAll(
      doc({ "/x": { get: { operationId: 'x() "/y" -> Unit\n POST z', responses: answers({ type: "object", required: ['a: Int }\ntype Evil = { "b'], properties: { 'a: Int }\ntype Evil = { "b': { type: "string" } } }) } } }),
    );
    expect(out.problems).toEqual([]);
    expect(out.view.apis[0]!.endpoints).toHaveLength(1);
    expect(out.view.types).toHaveLength(1);
  });

  it("explains files it can't read", () => {
    const msg = (t: string) => { const r = parseOpenApi(t); return r.ok ? "" : r.message; };
    expect(msg("openapi: 3.0.0\ninfo:\n")).toContain("This file is YAML");
    expect(msg("{")).toBe("This is not a JSON file.");
    expect(msg("[]")).toBe("This is not an OpenAPI file.");
    expect(msg('{"a":1}')).toContain("not an OpenAPI file");
    expect(msg(doc({}))).toBe("This file describes no requests.");
  });

  it("does not hang on a description that repeats itself", () => {
    const schemas: Record<string, unknown> = {};
    for (let i = 0; i < 30; i++) schemas[`T${i}`] = { type: "object", properties: Object.fromEntries(Array.from({ length: 20 }, (_, j) => [`f${j}`, { $ref: `#/components/schemas/T${i + 1}` }])) };
    const t0 = performance.now();
    const d = read(doc({ "/x": { get: { responses: answers({ $ref: "#/components/schemas/T0" }) } } }, schemas));
    expect(performance.now() - t0).toBeLessThan(2000);
    expect(d.operations[0]!.notes.join()).toContain("very large");
  });

  it.runIf(wasmAvailable)("knows the address's own path and requests that are there", async () => {
    const c = new LocalEngineClient(loadWasm());
    const { view } = await c.open(URI, APP.replace("8080\"", '8080/api"').replace("config.mes_url\n", 'config.mes_url\n  GET item(serial: String) "/items/{serial}" -> Json\n'));
    const api = view.apis[0]!;
    expect(pathPrefix("/api", view, api)).toBe("");
    expect(pathPrefix("/v2", view, api)).toBe("/v2");
    const d = read(doc({ "/items/{id}": { get: { responses: ok } }, "/items": { get: { responses: ok } } }));
    expect(d.operations.map((o) => alreadyThere(o, api, ""))).toEqual([true, false]);
  });
});
