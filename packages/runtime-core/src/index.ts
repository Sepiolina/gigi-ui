import { createHostBridgeInfo, type HostBridgeInfo } from "@gembarq/host-bridge";
import { IR_VERSION } from "@gembarq/ir-types";

export { ALERT_HOLD_MS, isHardAlert, type AlertKind, type AlertNote, type AlertView } from "./alerts.js";
export * from "./behavior.js";
export { BUILTIN_LANGUAGES, type BuiltinText } from "./builtin-texts.js";
export * from "./behaviors/index.js";
export * from "./behaviors/conformance-kit.js";
export * from "./clock.js";
export * from "./conformance.js";
export * from "./csv.js";
export * from "./engine.js";
export { requestByHand } from "./engine-http.js";
export type { RunStep } from "./engine-state.js";
export * from "./eval.js";
export { languageName, matchLanguage } from "./languages.js";
export * from "./logger.js";
export * from "./operator.js";
export { patternOf, patternProblem, Pattern, type Hit } from "./pattern.js";
export * from "./sample.js";
export type { BannerMessage, LockField, LockPanelView } from "./screen-parts.js";
export * from "./signal.js";
export * from "./text-tools.js";
export * from "./trace.js";
export * from "./value.js";
export { WordFinder, wordFinder } from "./word-finder.js";

/** Runtime engine diagnostic metadata. */
export interface RuntimeStatus {
  readonly irVersion: typeof IR_VERSION;
  readonly host: HostBridgeInfo;
}

export function createRuntimeStatus(kind: HostBridgeInfo["kind"]): RuntimeStatus {
  return {
    irVersion: IR_VERSION,
    host: createHostBridgeInfo(kind),
  };
}
