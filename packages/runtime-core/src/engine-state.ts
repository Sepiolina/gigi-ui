/**
 * The engine's own bookkeeping: scopes, handlers, runs and the trigger events it dispatches
 * (RFC-001 §9). Internal to the runtime; not exported from the package.
 */

import type { IrHandler, IrPlace, IrStation } from "@gembarq/ir-types";
import type { BehaviorInstance } from "./behavior.js";
import type { ScreenParts } from "./screen-parts.js";
import type { RuntimeValue } from "./value.js";

export type ScopeState = "active" | "exiting" | "disposed";

export interface HandlerRuntimeState {
  readonly scopeKind: "app" | "station";
  readonly handler: IrHandler;
  /** The event in words for logs (`sign_in.click`, `Login.enter`). */
  readonly eventName: string;
  activeRun: RunContext | null;
  readonly queue: QueuedTrigger[];
}

/** A trigger waiting in line. Its conditions are tested again when its turn comes (A-48). */
export interface QueuedTrigger {
  readonly binders: readonly RuntimeValue[];
  readonly cascadeDepth: number;
}

export interface ScopeRuntime {
  readonly kind: "app" | "station";
  readonly scopeId: string;
  readonly epoch: number;
  readonly stationId: number | null;
  readonly stationDef: IrStation | null;
  readonly controller: AbortController;
  readonly unlinkParent: () => void;
  state: ScopeState;
  locals: RuntimeValue[];
  readonly behaviors: Map<number, BehaviorInstance>;
  readonly handlerStates: Map<number, HandlerRuntimeState>;
  /** Popups, locked values and banners of the screen (A-81, A-82); `null` for the app. */
  parts: ScreenParts | null;
}

export interface RunContext {
  readonly runId: number;
  readonly scope: ScopeRuntime;
  readonly handlerState: HandlerRuntimeState;
  readonly controller: AbortController;
  readonly unlinkScope: () => void;
  readonly cascadeDepth: number;
  readonly inAppError: boolean;
  /** Clock time the run started, for the event log. */
  readonly startedAt: number;
  segmentWrites: Map<string, SegmentWriteRecord>;
}

/**
 * One thing a run did, for Studio's marks in the Event Sheet (A-50). The spans are the source
 * byte spans of the IR.
 */
export interface RunStep {
  readonly runId: number;
  /** Span of the event that is running. */
  readonly event: readonly [number, number];
  /** Span of the action, or `null` when the run starts. */
  readonly action: readonly [number, number] | null;
  /** The branch (`when`) or answer (`match`) of `action` that was taken, from 0. */
  readonly part?: number;
}

export interface SegmentWriteRecord {
  readonly place: IrPlace;
  readonly epoch: number;
  readonly oldValue: RuntimeValue;
}

export type TriggerEvent =
  | { readonly kind: "app_lifecycle"; readonly event: string; readonly binders: readonly RuntimeValue[]; readonly cascadeDepth: number }
  | { readonly kind: "station_lifecycle"; readonly stationId: number; readonly epoch: number; readonly event: string; readonly binders: readonly RuntimeValue[]; readonly cascadeDepth: number }
  | { readonly kind: "change"; readonly place: IrPlace; readonly epoch: number; readonly oldValue: RuntimeValue; readonly newValue: RuntimeValue; readonly cascadeDepth: number }
  | { readonly kind: "app_behavior"; readonly behavior: number; readonly event: string; readonly binders: readonly RuntimeValue[]; readonly cascadeDepth: number }
  | { readonly kind: "station_behavior"; readonly stationId: number; readonly epoch: number; readonly behavior: number; readonly event: string; readonly binders: readonly RuntimeValue[]; readonly cascadeDepth: number }
  | { readonly kind: "widget"; readonly stationId: number; readonly epoch: number; readonly widget: number; readonly event: string; readonly binders: readonly RuntimeValue[]; readonly cascadeDepth: number };

export type StepOutcome =
  | { readonly kind: "continue" }
  | { readonly kind: "stop" }
  | { readonly kind: "goto"; readonly stationId: number }
  | { readonly kind: "aborted" };
