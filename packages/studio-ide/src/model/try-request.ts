/**
 * **Try it** on a request of a made-up server (A-74): the values it sends, and what comes back. The
 * call goes to a made-up server of its own, so the app and its rows do not notice. Pure.
 */
import type { HttpRequestSpec, HttpResponse } from "@gembarq/host-bridge";
import type { IrApp, IrTy } from "@gembarq/ir-types";
import { MockHost, type MockResponseRule, type MockScenarioFile } from "@gembarq/mock-sim";
import { decodeWireValue, requestByHand, sampleWireValue, type RuntimeValue } from "@gembarq/runtime-core";
import { message, tr } from "../i18n/index.js";
import { callDetail, type CallDetail } from "../preview/call-detail.js";
import { sampleAnswer } from "../preview/sample-mocks.js";
import { misfits, typeWords } from "./fits.js";
import type { Target } from "./made-up-server.js";
import { isNumbered, roleOf } from "./server-data.js";

/** One value that the request sends. */
export interface TryField {
  readonly name: string;
  readonly kind: "path" | "query" | "header" | "body";
  readonly ty: IrTy;
}

/** The values to fill in, or why this request cannot be tried here. */
export function tryFields(t: Target): readonly TryField[] | string {
  if (!t.endpoint) return tr("Pick one request to try.");
  if (t.endpoint.method === "SSE") return tr("This one keeps listening, so it can't be tried with one request.");
  if (["file", "bytes"].includes(t.endpoint.response.k)) return tr("This request answers with a file. Play the app to try it.");
  if ((t.endpoint.body_mode ?? "json") !== "json" || t.endpoint.params.some((p) => p.kind === "part")) return tr("This request sends a form or files. Play the app to try it.");
  return t.endpoint.params.map((p) => ({ name: p.name, kind: p.kind as TryField["kind"], ty: p.ty }));
}

const apiOf = (ir: IrApp, t: Target) => ir.apis.find((a) => a.name === t.api)!;

/** Values to start with: a row that is there for an address such as `/orders/{id}`, else examples; what may be left out is. */
export function tryStart(ir: IrApp, file: MockScenarioFile, t: Target): Readonly<Record<string, unknown>> {
  const fields = tryFields(t);
  if (typeof fields === "string") return {};
  const inPath = fields.filter((f) => f.kind === "path");
  const c = Object.values(file.collections ?? {}).find((x) => ["read", "change", "delete"].includes(roleOf(t.endpoint!, x) ?? ""));
  const key = inPath.length === 1 ? c?.rows?.[0]?.[c.key ?? "id"] : undefined;
  return Object.fromEntries(
    fields.map((f) => [f.name, f.kind === "path" && key !== undefined ? key : f.ty.k === "opt" ? null : f.kind !== "body" && f.ty.k === "list" ? [] : sampleWireValue(f.ty, ir, apiOf(ir, t).json_case, f.name)]),
  );
}

export interface TryResult {
  readonly call: CallDetail;
  /** How long the answer takes, in ms. */
  readonly ms: number;
  /** What the app could not read in it, in words. */
  readonly misfits: readonly string[];
}

/** The request with these values, or what is wrong with one of them. */
export function trySpec(ir: IrApp, t: Target, values: Readonly<Record<string, unknown>>): HttpRequestSpec | string {
  const api = apiOf(ir, t);
  const args: RuntimeValue[] = [];
  for (const p of t.endpoint!.params) {
    const v = values[p.name] ?? null;
    const read = decodeWireValue(v, p.ty, ir, api.json_case);
    if (!read.ok) {
      const bad = misfits(v, p.ty, ir, api.json_case)[0];
      if (!bad) return message(read.message);
      const should = typeWords(p.ty, ir) ?? tr("something else");
      if (bad.at.length > 0) return bad.text;
      return v === null ? tr("{1} is empty, but should be {2}.", `“${p.name}”`, should) : tr("{1} should be {2}.", `“${p.name}”`, should);
    }
    args.push(read.value);
  }
  return requestByHand(ir, api, t.endpoint!, args);
}

/** Sends it to the made-up server as the file and the switches say, with the rows of the start. */
export async function tryRequest(ir: IrApp, file: MockScenarioFile, scenario: string, switches: Readonly<Record<string, MockResponseRule>>, t: Target, spec: HttpRequestSpec): Promise<TryResult> {
  // Nobody waits here: the time that an answer takes is told instead.
  const host = new MockHost({ scenarioFile: file, initialScenario: scenario, sample: (a, e) => sampleAnswer(ir, a, e), numbered: (name) => isNumbered(ir, file, name), schedule: (fn) => queueMicrotask(fn) });
  host.setSwitches(switches);
  let call: CallDetail | null = null;
  let ms = 0;
  host.onActivity((a) => {
    if (a.kind === "response") ms = a.latencyMs;
    else if (a.kind === "call") call = callDetail(0, a.spec, a.response, a.tries, a.sample, { rule: a.rule, noCase: a.noCase, switched: a.switched });
  });
  const res: HttpResponse = await host.httpRequest(spec, new AbortController().signal);
  const wrong = res.ok && t.endpoint!.response.k !== "unit" ? misfits(res.body, t.endpoint!.response, ir, apiOf(ir, t).json_case).map((m) => m.text) : [];
  return { call: call ?? callDetail(0, spec, res, 1, false), ms, misfits: wrong };
}
