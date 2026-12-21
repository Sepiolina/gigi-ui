import { FakeHost } from "@gembarq/host-bridge";
import type { IrApp, IrTy } from "@gembarq/ir-types";
import {
  FakeKeySource,
  type BehaviorContext,
  type BehaviorDefinition,
  type BehaviorInstance,
} from "../behavior.js";
import { VirtualClock } from "../clock.js";
import { TraceLog } from "../trace.js";
import type { RuntimeValue } from "../value.js";

/** Environment created for testing a single behavior under [`behaviorConformance`]. */
export interface BehaviorConformanceHarness {
  readonly host: FakeHost;
  readonly clock: VirtualClock;
  readonly keySource: FakeKeySource;
  readonly trace: TraceLog;
  readonly controller: AbortController;
  readonly instance: BehaviorInstance;
  readonly emittedBeforeAbort: Array<{ readonly event: string; readonly binders: readonly RuntimeValue[] }>;
  readonly emittedAfterAbort: Array<{ readonly event: string; readonly binders: readonly RuntimeValue[] }>;
  readonly toasts: Array<{ readonly severity: string; readonly text: string }>;
}

/** Options for [`runBehaviorConformance`]. */
export interface BehaviorConformanceOptions {
  readonly ir?: IrApp;
  readonly props?: Readonly<Record<string, RuntimeValue>>;
  /** Bound state fields of `writes` props (`RecordStore.rows`, A-44); `writeBind` updates `value`. */
  readonly binds?: Readonly<Record<string, { readonly ty: IrTy; value: RuntimeValue }>>;
  /** Hook executed while scope is active (e.g. start timer, open stream, press prefix). */
  readonly activate?: (h: BehaviorConformanceHarness) => void | Promise<void>;
  /** Hook executed AFTER `controller.abort()` + `dispose()` to prove nothing fires post-abort. */
  readonly stimulateAfterAbort: (h: BehaviorConformanceHarness) => void | Promise<void>;
}

const MINIMAL_IR: IrApp = {
  ir_version: 1,
  app: { name: "Conformance", version: "0.1.0", lang: 1, theme: null, start_station: 0 },
  requires: { behaviors: [], host_capabilities: [] },
  config: [],
  types: [],
  enums: [],
  globals: [],
  apis: [
    {
      id: 0,
      name: "TestApi",
      base_url: { kind: "literal", value: "http://local" },
      auth: { kind: "none" },
      timeout_ms: 5000,
      retry: null,
      headers: {},
      max_response_bytes: null,
      json_case: null,
      endpoints: [
        {
          id: 0,
          name: "events",
          method: "SSE",
          path: [{ seg: "lit", text: "/events" }],
          body_mode: null,
          idempotent: true,
          timeout_ms: null,
          retry: null,
          params: [],
          response: { k: "string" },
        },
      ],
    },
  ],
  app_scope: { behaviors: [], handlers: [] },
  stations: [],
  source_map: { file: "conformance.gembarq" },
};

/**
 * Shared behavior conformance kit (RFC-001 §10.9, §13.4).
 *
 * Verifies the core lifecycle invariant for any behavior plugin:
 * 1. Behavior registers resources with `ctx.signal`.
 * 2. After `controller.abort()` + `dispose()`, zero triggers fire and zero timers/streams/watchers/key listeners leak.
 */
export async function runBehaviorConformance(
  def: BehaviorDefinition,
  options: BehaviorConformanceOptions,
): Promise<BehaviorConformanceHarness> {
  const host = new FakeHost();
  const clock = new VirtualClock(0);
  const keySource = new FakeKeySource();
  const trace = new TraceLog();
  const controller = new AbortController();
  const emittedBeforeAbort: Array<{ readonly event: string; readonly binders: readonly RuntimeValue[] }> = [];
  const emittedAfterAbort: Array<{ readonly event: string; readonly binders: readonly RuntimeValue[] }> = [];
  const toasts: Array<{ readonly severity: string; readonly text: string }> = [];

  host.scopeOpen("station:Test#1", "app");

  let aborted = false;
  const ctx: BehaviorContext = {
    ir: options.ir ?? MINIMAL_IR,
    scope: "station",
    scopeId: "station:Test#1",
    epoch: 1,
    behaviorId: 0,
    name: `test_${def.kind.toLowerCase()}`,
    props: options.props ?? {},
    signal: controller.signal,
    host,
    clock,
    trace,
    keySource,
    resolveApiRequestMeta: () => ({ headers: {}, auth: { kind: "none" } }),
    emitToast: (severity, text) => {
      toasts.push({ severity, text });
    },
    bindType: (prop) => options.binds?.[prop]?.ty ?? null,
    readBind: (prop) => options.binds?.[prop]?.value ?? null,
    writeBind: (prop, value) => {
      const slot = options.binds?.[prop];
      if (slot && !aborted) slot.value = value;
    },
    emit: (event, binders = []) => {
      if (aborted) {
        emittedAfterAbort.push({ event, binders });
      } else {
        emittedBeforeAbort.push({ event, binders });
      }
    },
  };

  const instance = def.create(ctx);
  const harness: BehaviorConformanceHarness = {
    host,
    clock,
    keySource,
    trace,
    controller,
    instance,
    emittedBeforeAbort,
    emittedAfterAbort,
    toasts,
  };

  if (options.activate) {
    await options.activate(harness);
  }

  aborted = true;
  controller.abort("station.exit");
  instance.dispose?.();
  host.scopeClose("station:Test#1");

  await options.stimulateAfterAbort(harness);

  if (emittedAfterAbort.length > 0) {
    throw new Error(
      `Behavior '${def.kind}' emitted ${emittedAfterAbort.length} trigger(s) AFTER abort: ${JSON.stringify(emittedAfterAbort)}`,
    );
  }
  if (clock.activeTimerCount !== 0) {
    throw new Error(
      `Behavior '${def.kind}' leaked ${clock.activeTimerCount} active timer(s) after abort`,
    );
  }
  if (host.activeSseCount !== 0) {
    throw new Error(
      `Behavior '${def.kind}' leaked ${host.activeSseCount} open SSE stream(s) after abort`,
    );
  }
  if (host.activeWatchCount !== 0) {
    throw new Error(
      `Behavior '${def.kind}' leaked ${host.activeWatchCount} active file watcher(s) after abort`,
    );
  }
  if (keySource.keyListenerCount !== 0 || keySource.blurListenerCount !== 0) {
    throw new Error(
      `Behavior '${def.kind}' leaked keyboard listener(s) after abort (key=${keySource.keyListenerCount}, blur=${keySource.blurListenerCount})`,
    );
  }

  return harness;
}
