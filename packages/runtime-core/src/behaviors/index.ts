import { BUILTIN_DESCRIPTORS, type DescriptorCatalog } from "@gembarq/ir-types";
import { BehaviorRegistry } from "../behavior.js";
import { alertBehavior } from "./alert.js";
import { audioCueBehavior } from "./audio-cue.js";
import { csvReaderBehavior } from "./csv-reader.js";
import { filePickerBehavior } from "./file-picker.js";
import { fileWatcherBehavior } from "./file-watcher.js";
import { folderBehavior } from "./folder.js";
import { httpClientBehavior } from "./http-client.js";
import { httpStreamBehavior } from "./http-stream.js";
import { inputFlowBehavior } from "./input-flow.js";
import { keyInputBehavior } from "./key-input.js";
import { logBehavior } from "./log.js";
import { recordStoreBehavior } from "./record-store.js";
import { timerBehavior } from "./timer.js";
import { toastBehavior } from "./toast.js";

export * from "./alert.js";
export * from "./audio-cue.js";
export * from "./csv-reader.js";
export * from "./file-picker.js";
export * from "./file-watcher.js";
export * from "./folder.js";
export * from "./http-client.js";
export * from "./http-stream.js";
export * from "./input-flow.js";
export * from "./key-input.js";
export * from "./log.js";
export * from "./record-store.js";
export * from "./timer.js";
export * from "./toast.js";

/** Creates a [`BehaviorRegistry`] populated with every built-in v1 behavior (RFC-001 §10.9, A-31, A-38, A-44, A-54, A-60). */
export function createDefaultBehaviorRegistry(): BehaviorRegistry {
  return new BehaviorRegistry()
    .register(alertBehavior)
    .register(audioCueBehavior)
    .register(csvReaderBehavior)
    .register(filePickerBehavior)
    .register(fileWatcherBehavior)
    .register(folderBehavior)
    .register(httpClientBehavior)
    .register(httpStreamBehavior)
    .register(inputFlowBehavior)
    .register(keyInputBehavior)
    .register(logBehavior)
    .register(recordStoreBehavior)
    .register(timerBehavior)
    .register(toastBehavior);
}

/** Single mismatch reported by [`checkDescriptorParity`]. */
export interface ParityMismatch {
  readonly kind: string;
  readonly message: string;
}

/**
 * Verifies exact 1:1 parity between the compiler's canonical Rust descriptors
 * (`BUILTIN_DESCRIPTORS`) and the TypeScript runtime [`BehaviorRegistry`] (RFC-001 §13.4).
 */
export function checkDescriptorParity(
  registry: BehaviorRegistry,
  catalog: DescriptorCatalog = BUILTIN_DESCRIPTORS,
): ParityMismatch[] {
  const mismatches: ParityMismatch[] = [];
  const expectedKinds = new Set(Object.keys(catalog.behaviors));

  for (const [kind, desc] of Object.entries(catalog.behaviors)) {
    const impl = registry.get(kind);
    if (!impl) {
      mismatches.push({ kind, message: `missing TS runtime implementation for '${kind}'` });
      continue;
    }
    if (impl.version !== desc.version) {
      mismatches.push({
        kind,
        message: `version mismatch: descriptor=${desc.version}, runtime=${impl.version}`,
      });
    }

    const expectedTriggers = Object.keys(desc.triggers).sort();
    const actualTriggers = [...impl.triggers].sort();
    if (JSON.stringify(expectedTriggers) !== JSON.stringify(actualTriggers)) {
      mismatches.push({
        kind,
        message: `triggers mismatch: descriptor=${JSON.stringify(expectedTriggers)}, runtime=${JSON.stringify(actualTriggers)}`,
      });
    }

    const expectedActions = Object.keys(desc.actions).sort();
    const actualActions = [...impl.actions].sort();
    if (JSON.stringify(expectedActions) !== JSON.stringify(actualActions)) {
      mismatches.push({
        kind,
        message: `actions mismatch: descriptor=${JSON.stringify(expectedActions)}, runtime=${JSON.stringify(actualActions)}`,
      });
    }

    const expectedExprs = Object.keys(desc.expressions).sort();
    const actualExprs = [...impl.expressions].sort();
    if (JSON.stringify(expectedExprs) !== JSON.stringify(actualExprs)) {
      mismatches.push({
        kind,
        message: `expressions mismatch: descriptor=${JSON.stringify(expectedExprs)}, runtime=${JSON.stringify(actualExprs)}`,
      });
    }
  }

  for (const kind of registry.kinds()) {
    if (!expectedKinds.has(kind)) {
      mismatches.push({
        kind,
        message: `runtime registered unknown behavior '${kind}' absent from compiler descriptors`,
      });
    }
  }

  return mismatches;
}
