import type { IrApi, IrApp, IrEndpoint, IrEndpointParam, IrTy } from "@gembarq/ir-types";
import { describe, expect, it } from "vitest";
import { buildHttpRequestSpec, requestByHand } from "./engine-http.js";
import type { RunContext } from "./engine-state.js";
import type { EvalEnv } from "./eval.js";
import { makeFileValue, type RuntimeValue } from "./value.js";

// What a call looks like on its way to a normal REST server (A-64).

const text: IrTy = { k: "string" };
const opt = (of: IrTy): IrTy => ({ k: "opt", of });
const status: IrTy = { k: "enum", id: 0 };
const order: IrTy = {
  k: "record",
  fields: [
    { name: "part_no", wire: "part_no", ty: text },
    { name: "state", wire: "Status", ty: opt(status) },
    { name: "note", wire: "note", ty: opt(text) },
    { name: "tags", wire: "tags", ty: { k: "list", of: text } },
  ],
};
const ir = {
  types: [{ id: 0, name: "Order", ty: order }],
  enums: [{ id: 0, name: "Status", variants: [{ name: "OnHold", wire: "on-hold" }] }],
} as unknown as IrApp;
const onHold = { $kind: "enum", enum: 0, variant: 0, name: "OnHold", wire: "on-hold" } as unknown as RuntimeValue;
const file = (id: string): RuntimeValue => makeFileValue({ id, name: `${id}.csv`, size: 1 });
const run = { runId: 1, scope: { scopeId: "app", epoch: 0 } } as unknown as RunContext;

type Param = [name: string, kind: IrEndpointParam["kind"], ty: IrTy, value: RuntimeValue, wire?: string];

function parts(params: Param[], ep: Partial<IrEndpoint> = {}): { readonly api: IrApi; readonly endpoint: IrEndpoint } {
  const api = { name: "Erp", base_url: { kind: "literal", value: "http://erp" }, auth: { kind: "none" }, timeout_ms: 5000, retry: null, headers: {}, json_case: "camel", endpoints: [] } as unknown as IrApi;
  const endpoint = {
    id: 0,
    name: "call",
    method: "POST",
    path: [{ seg: "lit", text: "/orders" }],
    body_mode: "json",
    idempotent: false,
    timeout_ms: null,
    retry: null,
    params: params.map(([name, kind, ty, , wire]) => ({ name, kind, ty, ...(wire ? { wire } : {}) })),
    response: { k: "unit" },
    ...ep,
  } as IrEndpoint;
  return { api, endpoint };
}

function send(params: Param[], ep: Partial<IrEndpoint> = {}): ReturnType<typeof buildHttpRequestSpec> {
  const { api, endpoint } = parts(params, ep);
  return buildHttpRequestSpec(ir, {} as EvalEnv, 1, run, api, endpoint, params.map((p) => p[3]));
}

describe("the address and the headers", () => {
  it("use the server's names and words, and repeat the name of a list", () => {
    const s = send([
      ["state", "query", { k: "list", of: status }, [onHold, onHold], "filter[state]"],
      ["one", "query", status, onHold],
      ["none_picked", "query", { k: "list", of: status }, []],
      ["left_out", "query", opt(text), null],
      ["zero", "query", { k: "int" }, 0],
      ["version", "header", { k: "int" }, 3, "If-Match"],
      ["langs", "header", { k: "list", of: text }, ["en", "th"], "Accept-Language"],
      ["absent", "header", opt(text), null],
    ]);
    expect(s.query).toEqual({ "filter[state]": ["on-hold", "on-hold"], one: "on-hold", zero: "0" });
    expect(s.headers).toEqual({ "If-Match": "3", "Accept-Language": "en,th" });
    expect(s.body).toEqual({ kind: "none" });
  });

  it("put the server's word in the path, safely", () => {
    const path: IrEndpoint["path"] = [{ seg: "lit", text: "/by/" }, { seg: "param", name: "state" }, { seg: "lit", text: "/" }, { seg: "param", name: "id" }];
    expect(send([["state", "path", status, onHold], ["id", "path", text, "A/1 ü"]], { path }).path).toBe("/by/on-hold/A%2F1%20%C3%BC");
  });
});

describe("a request by hand (A-74)", () => {
  it("is what the app would send, without its sign-in and its own headers", () => {
    const params: Param[] = [["state", "path", status, onHold], ["part", "query", text, "P-1"], ["match", "header", text, "3", "If-Match"], ["order", "body", { k: "type_ref", id: 0 }, { part_no: "P-1", state: onHold, note: null, tags: [] } as unknown as RuntimeValue]];
    const path: IrEndpoint["path"] = [{ seg: "lit", text: "/orders/" }, { seg: "param", name: "state" }];
    const own = { auth: { kind: "bearer", secret: "erp" }, headers: { "X-Line": { op: "const", value: "L1" } } } as unknown as Partial<IrApi>;
    const { api, endpoint } = parts(params, { path, method: "PATCH" });
    const byHand = requestByHand(ir, { ...api, ...own }, endpoint, params.map((p) => p[3]));
    const { reqId: _1, scopeId: _2, runId: _3, epoch: _4, ...sent } = send(params, { path, method: "PATCH" });
    expect(byHand).toMatchObject(sent);
    expect(byHand).toMatchObject({ path: "/orders/on-hold", headers: { "If-Match": "3" }, auth: { kind: "none" } });
    expect(JSON.stringify(byHand)).not.toMatch(/erp"|X-Line/);
  });
});

describe("the body", () => {
  const row = { part_no: "P-1", state: onHold, note: null, tags: ["a", "b"] } as unknown as RuntimeValue;
  const ref: IrTy = { k: "type_ref", id: 0 };

  it("writes empty fields as null, or leaves them out when asked to", () => {
    expect(send([["o", "body", ref, row]]).body).toEqual({ kind: "json", value: { partNo: "P-1", Status: "on-hold", note: null, tags: ["a", "b"] } });
    expect(send([["o", "body", ref, row]], { omit_none: true }).body).toEqual({ kind: "json", value: { partNo: "P-1", Status: "on-hold", tags: ["a", "b"] } });
    expect(send([["o", "body", opt(ref), null]]).body).toEqual({ kind: "json", value: null });
    expect(send([["o", "body", opt(ref), null]], { omit_none: true }).body).toEqual({ kind: "none" });
  });

  it("fills a form with values, or with the fields of a record", () => {
    const form = { body_mode: "form" };
    expect(send([["user", "body", text, "ann", "username"], ["empty", "body", opt(text), null]], form).body).toEqual({ kind: "form", fields: { username: "ann" } });
    expect(send([["o", "body", ref, row]], form).body).toEqual({ kind: "form", fields: { partNo: "P-1", Status: "on-hold", tags: ["a", "b"] } });
  });

  it("sends plain values next to files as text, and records as JSON", () => {
    const body = send(
      [
        ["doc", "part", { k: "file" }, file("f1"), "attachment"],
        ["more", "part", { k: "list", of: { k: "file" } }, [file("f2"), file("f3")]],
        ["state", "part", status, onHold],
        ["tags", "part", { k: "list", of: text }, ["a", "b"]],
        ["note", "part", opt(text), null],
        ["o", "part", ref, { part_no: "P-1", state: null, note: null, tags: [] } as unknown as RuntimeValue],
      ],
      { body_mode: "multipart", omit_none: true },
    ).body;
    expect(body).toEqual({
      kind: "multipart",
      parts: [
        { kind: "file", name: "attachment", fileId: "f1" },
        { kind: "files", name: "more", fileIds: ["f2", "f3"] },
        { kind: "text", name: "state", value: "on-hold" },
        { kind: "text", name: "tags", value: "a" },
        { kind: "text", name: "tags", value: "b" },
        { kind: "json", name: "o", value: { partNo: "P-1", tags: [] } },
      ],
    });
  });
});
