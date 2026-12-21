import type { IrApi, IrApp, IrEndpoint } from "@gembarq/ir-types";
import { emptyScenarioFile, type MockResponseRule, type MockScenarioFile } from "@gembarq/mock-sim";
import { sampleWireValue } from "@gembarq/runtime-core";

/** A rule for `ep` with an answer made from its declared type (A-48). */
function sampleRule(ir: IrApp, api: IrApi, ep: IrEndpoint): MockResponseRule {
  const body = sampleWireValue(ep.response, ir, api.json_case, ep.name);
  // A stream sends one message and stays open for the simulator's own.
  if (ep.method === "SSE") return { events: [{ delay_ms: 500, data: body }], keep_open: true };
  return { status: 200, body };
}

/** The starting `<app>.mocks.json` of an app: an answer that fits for every endpoint. */
export function starterScenarios(ir: IrApp): MockScenarioFile {
  return emptyScenarioFile(Object.fromEntries(ir.apis.flatMap((a) => a.endpoints.map((e) => [`${a.name}.${e.name}`, sampleRule(ir, a, e)]))));
}

/** The answer to a call that no scenario mentions yet; streams wait for the simulator instead. */
export function sampleAnswer(ir: IrApp, api: string, endpoint: string): MockResponseRule | undefined {
  const a = ir.apis.find((x) => x.name === api);
  const e = a?.endpoints.find((x) => x.name === endpoint);
  return a && e && e.method !== "SSE" ? sampleRule(ir, a, e) : undefined;
}
