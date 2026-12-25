/**
 * Turns an endpoint call into the host's HTTP request: path, query, headers, body, sign-in and
 * retry (RFC-001 §7, §9.8).
 */

import type { HttpAuthSpec, HttpBodySpec, HttpRequestSpec, HttpResponseKind } from "@gembarq/host-bridge";
import type { IrApi, IrApp, IrEndpoint, IrTy } from "@gembarq/ir-types";
import type { RunContext } from "./engine-state.js";
import { evalExpr, type EvalEnv } from "./eval.js";
import { applyJsonCase, encodeWireValue, formatValue, isEnumValue, isFileValue, isRecordValue, wireText, type RuntimeValue } from "./value.js";

/** The API's own headers, evaluated now. */
function apiHeaders(api: IrApi, env: EvalEnv): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [hk, hv] of Object.entries(api.headers)) {
    headers[hk] = wireText(evalExpr(hv, env));
  }
  return headers;
}

/** The API's sign-in, evaluated now. */
function apiAuth(api: IrApi, env: EvalEnv): HttpAuthSpec {
  if (api.auth.kind === "profile") return { kind: "profile", name: api.auth.name };
  if (api.auth.kind === "bearer") return { kind: "bearer", token: formatValue(evalExpr(api.auth.expr, env)) };
  return { kind: "none" };
}

/** Headers and sign-in of an API, for behaviors that call it (`HttpStream`). */
export function apiRequestMeta(
  api: IrApi | undefined,
  env: EvalEnv,
): { readonly headers: Readonly<Record<string, string>>; readonly auth: HttpAuthSpec } {
  if (!api) return { headers: {}, auth: { kind: "none" } };
  return { headers: apiHeaders(api, env), auth: apiAuth(api, env) };
}

/**
 * A decode message for the log: where and what was expected, without the value that came
 * (answers are never logged, A-38).
 */
export function withoutValues(message: string): string {
  return message.replace(/, got .*$/s, "").replace(/invalid variant .* for enum (\w+)$/s, "not a value of enum $1");
}

/** The path, the values after `?` and the request's own headers (requests and event streams alike). */
export function addressAndHeaders(
  ep: IrEndpoint,
  args: readonly RuntimeValue[],
): { readonly path: string; readonly query: Record<string, string | string[]>; readonly headers: Record<string, string> } {
  const byName = new Map(ep.params.map((p, i) => [p.name, args[i] ?? null]));
  const query: Record<string, string | string[]> = {};
  const headers: Record<string, string> = {};
  for (const p of ep.params) {
    const v = byName.get(p.name) ?? null;
    if (v === null) continue;
    if (p.kind === "query") addField(query, p.wire ?? p.name, v);
    else if (p.kind === "header") headers[p.wire ?? p.name] = wireText(v);
  }
  const path = ep.path.map((seg) => (seg.seg === "lit" ? seg.text : encodeURIComponent(wireText(byName.get(seg.name) ?? "")))).join("");
  return { path, query, headers };
}

/** Adds a value; a list repeats the name, and an empty one adds nothing. */
function addField(out: Record<string, string | string[]>, name: string, v: RuntimeValue): void {
  if (!Array.isArray(v)) out[name] = wireText(v);
  else if (v.length > 0) out[name] = v.map(wireText);
}

type MultipartParts = Extract<HttpBodySpec, { kind: "multipart" }>["parts"][number][];

function requestBody(ir: IrApp, api: IrApi, ep: IrEndpoint, args: readonly RuntimeValue[]): HttpBodySpec {
  const omit = ep.omit_none === true;
  const sent = ep.params.flatMap((param, i) => (param.kind === "body" || param.kind === "part" ? [{ param, name: param.wire ?? param.name, v: args[i] ?? null }] : []));
  if (ep.body_mode === "multipart") {
    const parts: MultipartParts = [];
    for (const { param, name, v } of sent) {
      if (isFileValue(v)) parts.push({ kind: "file", name, fileId: v.handle.id });
      else if (Array.isArray(v) && v.every((x) => isFileValue(x))) parts.push({ kind: "files", name, fileIds: v.map((f) => f.handle.id) });
      // An empty value has no part; the server sees that it was left out.
      else if (v === null) continue;
      else if (Array.isArray(v) && v.every(isPlain)) for (const one of v) parts.push({ kind: "text", name, value: wireText(one) });
      else if (isPlain(v)) parts.push({ kind: "text", name, value: wireText(v) });
      else parts.push({ kind: "json", name, value: encodeWireValue(v, param.ty, ir, api.json_case, omit) });
    }
    return { kind: "multipart", parts };
  }
  if (sent.length === 0) return { kind: "none" };
  if (ep.body_mode === "form") {
    const fields: Record<string, string | string[]> = {};
    for (const { param, name, v } of sent) {
      if (v === null) continue;
      if (!isRecordValue(v)) addField(fields, name, v);
      // The fields of a record are the fields of the form.
      else for (const [k, f] of recordFields(v, param.ty, ir, api.json_case)) if (f !== null) addField(fields, k, f);
    }
    return { kind: "form", fields };
  }
  const { param, v } = sent.at(-1)!;
  if (v === null && omit) return { kind: "none" };
  return { kind: "json", value: encodeWireValue(v, param.ty, ir, api.json_case, omit) };
}

const isPlain = (v: RuntimeValue): boolean => typeof v !== "object" || isEnumValue(v);

/** A record's values under the server's names. */
function recordFields(v: { readonly [name: string]: RuntimeValue }, ty: IrTy, ir: IrApp, jsonCase: string | null | undefined): [string, RuntimeValue][] {
  let t = ty;
  while (t.k === "opt" || t.k === "type_ref") {
    const next = t.k === "opt" ? t.of : ir.types[t.id]?.ty;
    if (!next) return Object.entries(v);
    t = next;
  }
  if (t.k !== "record") return Object.entries(v);
  return t.fields.map((f) => [f.wire !== f.name ? f.wire : applyJsonCase(f.name, jsonCase), v[f.name] ?? null]);
}

/** The request for one endpoint call of `run`. */
export function buildHttpRequestSpec(
  ir: IrApp,
  env: EvalEnv,
  reqId: number,
  run: RunContext,
  api: IrApi,
  ep: IrEndpoint,
  args: readonly RuntimeValue[],
): HttpRequestSpec {
  const { path, query, headers } = addressAndHeaders(ep, args);
  const body = requestBody(ir, api, ep, args);

  const auth = apiAuth(api, env);

  const responseKind: HttpResponseKind =
    ep.response.k === "unit"
      ? "unit"
      : ep.response.k === "bytes"
        ? "bytes"
        : ep.response.k === "file"
          ? "file"
          : "json";

  const retryCfg = ep.retry ?? api.retry;
  const baseSpec: HttpRequestSpec = {
    reqId,
    scopeId: run.scope.scopeId,
    epoch: run.scope.epoch,
    runId: run.runId,
    api: api.name,
    endpoint: ep.name,
    method: ep.method,
    path,
    query,
    headers: { ...apiHeaders(api, env), ...headers },
    body,
    responseKind,
    timeoutMs: ep.timeout_ms ?? api.timeout_ms,
    idempotent: ep.idempotent,
    auth,
  };

  return retryCfg
    ? { ...baseSpec, retry: { max: retryCfg.max, backoffMs: retryCfg.backoff_ms } }
    : baseSpec;
}

/**
 * The request for one call with values given by hand (Studio's **Try it**, A-74). The app's own
 * headers and sign-in are left out, because they need a running app.
 */
export function requestByHand(ir: IrApp, api: IrApi, ep: IrEndpoint, args: readonly RuntimeValue[]): HttpRequestSpec {
  return {
    reqId: 0,
    scopeId: "try",
    epoch: 0,
    runId: 0,
    api: api.name,
    endpoint: ep.name,
    method: ep.method,
    ...addressAndHeaders(ep, args),
    body: requestBody(ir, api, ep, args),
    responseKind: ep.response.k === "unit" ? "unit" : "json",
    timeoutMs: ep.timeout_ms ?? api.timeout_ms,
    idempotent: ep.idempotent,
    auth: { kind: "none" },
  };
}
