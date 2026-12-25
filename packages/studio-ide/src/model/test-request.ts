/** One request sent by hand to a test server (A-52): its values, its spec and whether the answer fits. Pure. */
import { tr } from "../i18n/index.js";
import type { HttpRequestSpec, HttpResponse } from "@gembarq/host-bridge";
import type { IrApp } from "@gembarq/ir-types";
import type { ApiView, EndpointView } from "@gembarq/ir-types/edit";
import { decodeWireValue, sampleWireValue } from "@gembarq/runtime-core";
import { durationMs, hasBody, pathNames } from "./connections.js";
import { parseSample } from "./sample-types.js";

/** Where a parameter goes. */
type Place = "path" | "query" | "header" | "body";

export interface TestValue {
  readonly name: string;
  /** Name on the server. */
  readonly wire: string;
  readonly typeSrc: string;
  readonly place: Place;
  /** Several values, typed with commas between them. */
  readonly list: boolean;
  readonly optional: boolean;
}

/** What to fill in, or why this request can only be tried in Live mode. */
export function testValues(ep: EndpointView): readonly TestValue[] | string {
  if (ep.method === "SSE") return tr("This one keeps listening, so it can't be tried with one request.");
  if (ep.bodyMode && ep.bodyMode !== "json") return tr("This request sends a form or files. Try it in Preview instead.");
  if (/^(File|Bytes)\b/.test(ep.responseSrc)) return tr("This request answers with a file. Studio does not download files.");
  const inPath = new Set(pathNames(ep.path));
  const out: TestValue[] = [];
  for (const p of ep.params) {
    const place = p.kind ?? (inPath.has(p.name) ? "path" : hasBody(ep.method) ? "body" : "query");
    if (place === "part") return tr("This request sends a form or files. Try it in Preview instead.");
    const list = place !== "body" && p.typeSrc.startsWith("List<");
    out.push({ name: p.name, wire: p.wire ?? p.name, typeSrc: p.typeSrc, place: place as Place, list, optional: list || p.typeSrc.endsWith("?") });
  }
  return out;
}

/** Starting text for each value: an example body when the app compiles. */
export function startValues(values: readonly TestValue[], ir: IrApp | null, api: string, endpoint: string): Record<string, string> {
  const a = ir?.apis.find((x) => x.name === api);
  const e = a?.endpoints.find((x) => x.name === endpoint);
  return Object.fromEntries(
    values.map((v) => {
      const ty = v.place === "body" ? e?.params.find((p) => p.name === v.name)?.ty : undefined;
      return [v.name, ty && ir ? JSON.stringify(sampleWireValue(ty, ir, a!.json_case, v.name), null, 2) : ""];
    }),
  );
}

/** What is still missing, by value name. */
export function valueProblems(values: readonly TestValue[], typed: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const v of values) {
    const text = (typed[v.name] ?? "").trim();
    if (!text) {
      if (!v.optional) out[v.name] = tr("Fill this in.");
    } else if (v.place === "body") {
      const p = parseSample(text);
      if (!p.ok) out[v.name] = p.message;
    }
  }
  return out;
}

const setting = (ep: EndpointView, api: ApiView, name: string): string | undefined =>
  [...ep.settings, ...api.settings].find((s) => s.name === name)?.exprSrc.trim();

/** The request as the runtime would send it, once and without trying again. */
export function testSpec(api: ApiView, ep: EndpointView, values: readonly TestValue[], typed: Readonly<Record<string, string>>): HttpRequestSpec {
  const text = (n: string): string => (typed[n] ?? "").trim();
  const several = (n: string): string[] => text(n).split(",").map((x) => x.trim()).filter(Boolean);
  const at = (place: Place): TestValue[] => values.filter((v) => v.place === place && text(v.name));
  const inPath = new Set(at("path").map((v) => v.name));
  const body = values.find((v) => v.place === "body" && text(v.name));
  return {
    reqId: 0,
    scopeId: "studio",
    epoch: 0,
    runId: 0,
    api: api.name,
    endpoint: ep.name,
    method: ep.method,
    path: ep.path.replace(/\{(\w+)\}/g, (_, n: string) => encodeURIComponent(inPath.has(n) ? text(n) : "")),
    query: Object.fromEntries(at("query").map((v) => [v.wire, v.list ? several(v.name) : text(v.name)])),
    headers: Object.fromEntries(at("header").map((v) => [v.wire, v.list ? several(v.name).join(",") : text(v.name)])),
    body: body ? { kind: "json", value: JSON.parse(text(body.name)) as unknown } : { kind: "none" },
    responseKind: ep.responseSrc === "Unit" ? "unit" : "json",
    timeoutMs: durationMs(setting(ep, api, "timeout") ?? "") ?? 30_000,
    idempotent: false,
    // The host uses the test server's own key, whatever the app names.
    auth: { kind: "profile", name: "test" },
  };
}

/** Why the app could not read this answer, or `null` when it fits (or nothing can be said). */
export function answerMisfit(res: HttpResponse, ir: IrApp | null, api: string, endpoint: string): string | null {
  const a = ir?.apis.find((x) => x.name === api);
  const e = a?.endpoints.find((x) => x.name === endpoint);
  if (!res.ok || !ir || !a || !e || e.response.k === "unit") return null;
  const read = decodeWireValue(res.body, e.response, ir, a.json_case);
  return read.ok ? null : read.message.replace(/^\$\.?/, "").replace(/^: /, "");
}
