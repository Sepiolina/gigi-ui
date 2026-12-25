import { createHostBridgeInfo, type HostBridgeInfo } from "@gembarq/host-bridge";
import { IR_VERSION } from "@gembarq/ir-types";

export * from "./types.js";
export * from "./mock-host.js";
export * from "./scenario-file.js";
export { jsonPlace, jsonProblem, type JsonProblem } from "./json-text.js";
export { NETWORKS, type NetworkName } from "./networks.js";

/**
 * REST Mock Simulator engine powering Gembarq Studio's Live Preview without hitting production APIs
 * (RFC-001 §8.5).
 */
export interface MockSimInfo {
  readonly irVersion: typeof IR_VERSION;
  readonly host: HostBridgeInfo;
}

export function createMockSimInfo(): MockSimInfo {
  return {
    irVersion: IR_VERSION,
    host: createHostBridgeInfo("mock"),
  };
}
export { samplePdf } from "./sample-pdf.js";
