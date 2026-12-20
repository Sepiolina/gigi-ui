import { FakeHost, type HttpErrorValue } from "@gembarq/host-bridge";
import type { IrApp, IrBehaviorScope } from "@gembarq/ir-types";
import { BehaviorRegistry, FakeKeySource } from "./behavior.js";
import { createDefaultBehaviorRegistry } from "./behaviors/index.js";
import { VirtualClock } from "./clock.js";
import { GembarqRuntime } from "./engine.js";
import type { RuntimeValue } from "./value.js";

/** Single scripted timeline event executed by [`runConformanceScenario`]. */
export type ConformanceAction =
  | { readonly kind: "widget"; readonly widget: string | number; readonly event: string; readonly binders?: readonly RuntimeValue[] }
  | { readonly kind: "behavior"; readonly scope: IrBehaviorScope; readonly behavior: string | number; readonly event: string; readonly binders?: readonly RuntimeValue[] }
  | { readonly kind: "bind"; readonly scope: "global" | "local"; readonly slot: number; readonly value: RuntimeValue }
  | { readonly kind: "http_resolve"; readonly reqId: number; readonly status: number; readonly body: unknown }
  | { readonly kind: "http_fail"; readonly reqId: number; readonly error: HttpErrorValue }
  | { readonly kind: "advance" };

/** Timed step in a scripted conformance scenario. */
export interface ConformanceStep {
  readonly atMs: number;
  readonly action: ConformanceAction;
}

/** Complete scripted conformance scenario definition (RFC-001 §9.10). */
export interface ConformanceScenario {
  readonly name: string;
  readonly ir: IrApp;
  readonly config?: Readonly<Record<string, RuntimeValue>>;
  readonly steps: readonly ConformanceStep[];
  readonly behaviors?: BehaviorRegistry;
}

/** Output returned after executing a [`ConformanceScenario`]. */
export interface ConformanceResult {
  readonly runtime: GembarqRuntime;
  readonly host: FakeHost;
  readonly clock: VirtualClock;
  readonly keySource: FakeKeySource;
  readonly traceLines: readonly string[];
}

/**
 * Executes a deterministic scripted conformance timeline on [`FakeHost`] + [`VirtualClock`]
 * and returns the exact trace and live runtime/host handles for assertions.
 */
export async function runConformanceScenario(
  scenario: ConformanceScenario,
): Promise<ConformanceResult> {
  const host = new FakeHost();
  const clock = new VirtualClock(0);
  const keySource = new FakeKeySource();
  const runtime = new GembarqRuntime({
    ir: scenario.ir,
    host,
    clock,
    keySource,
    behaviors: scenario.behaviors ?? createDefaultBehaviorRegistry(),
    ...(scenario.config !== undefined ? { config: scenario.config } : {}),
  });

  runtime.start();
  await runtime.settle();

  for (const step of scenario.steps) {
    if (step.atMs > clock.now()) {
      clock.advanceTo(step.atMs);
      await runtime.settle();
    }

    const act = step.action;
    switch (act.kind) {
      case "widget":
        runtime.emitWidgetEvent(act.widget, act.event, act.binders ?? []);
        break;
      case "behavior":
        runtime.emitBehaviorEvent(act.scope, act.behavior, act.event, act.binders ?? []);
        break;
      case "bind":
        runtime.writeTwoWayBind({ scope: act.scope, slot: act.slot, fields: [] }, act.value);
        break;
      case "http_resolve":
        host.resolveHttp(act.reqId, act.status, act.body);
        break;
      case "http_fail":
        host.failHttp(act.reqId, act.error);
        break;
      case "advance":
        break;
    }

    await runtime.settle();
  }

  return {
    runtime,
    host,
    clock,
    keySource,
    traceLines: runtime.trace.formatLines(),
  };
}
