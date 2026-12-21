/**
 * Turns an endpoint call into the host's HTTP request: path, query, headers, body, sign-in and
 * retry (RFC-001 §7, §9.8).
 */

import type { HttpAuthSpec, HttpBodySpec, HttpRequestSpec, HttpResponseKind } from "@gembarq/host-bridge";
import type { IrApi, IrApp, IrEndpoint } from "@gembarq/ir-types";
import type { RunContext } from "./engine-state.js";
import { evalExpr, type EvalEnv } from "./eval.js";
import { encodeWireValue, formatValue, isFileValue, type RuntimeValue } from "./value.js";

/** The API's own headers, evaluated now. */
function apiHeaders(api: IrApi, env: EvalEnv): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [hk, hv] of Object.entries(api.headers)) {
    headers[hk] = formatValue(evalExpr(hv, env));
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
  const paramByName = new Map<string, RuntimeValue>();
  const query: Record<string, string> = {};
  const headers: Record<string, string> = {};

  Object.assign(headers, apiHeaders(api, env));

  let body: HttpBodySpec = { kind: "none" };
  const multipartParts: Array<
    | { readonly kind: "json"; readonly name: string; readonly value: unknown }
    | { readonly kind: "file"; readonly name: string; readonly fileId: string }
    | { readonly kind: "files"; readonly name: string; readonly fileIds: readonly string[] }
  > = [];
  const formFields: Record<string, string> = {};

  for (let i = 0; i < ep.params.length; i++) {
    const param = ep.params[i]!;
    const argVal = args[i] ?? null;
    paramByName.set(param.name, argVal);

    switch (param.kind) {
      case "path":
        break;
      case "query":
        if (argVal !== null) {
          query[param.name] = formatValue(argVal);
        }
        break;
      case "header":
        if (argVal !== null) {
          headers[param.name] = formatValue(argVal);
        }
        break;
      case "body":
        if (ep.body_mode === "form") {
          formFields[param.name] = formatValue(argVal);
          body = { kind: "form", fields: formFields };
        } else {
          body = {
            kind: "json",
            value: encodeWireValue(argVal, param.ty, ir, api.json_case),
          };
        }
        break;
      case "part":
        if (isFileValue(argVal)) {
          multipartParts.push({ kind: "file", name: param.name, fileId: argVal.handle.id });
        } else if (Array.isArray(argVal) && argVal.every((x) => isFileValue(x))) {
          multipartParts.push({
            kind: "files",
            name: param.name,
            fileIds: argVal.map((f) => f.handle.id),
          });
        } else {
          multipartParts.push({
            kind: "json",
            name: param.name,
            value: encodeWireValue(argVal, param.ty, ir, api.json_case),
          });
        }
        break;
    }
  }

  if (ep.body_mode === "multipart") {
    body = { kind: "multipart", parts: multipartParts };
  }

  let path = "";
  for (const seg of ep.path) {
    if (seg.seg === "lit") {
      path += seg.text;
    } else {
      const pv = paramByName.get(seg.name);
      path += encodeURIComponent(formatValue(pv ?? ""));
    }
  }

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
    headers,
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
