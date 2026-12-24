/**
 * What an operator does with the widgets of the open screen, as the runtime hears it (A-66).
 * The renderer calls these when a button is pressed or a field is filled in, and an app test
 * calls the same ones, so a test does exactly what a person does. No DOM.
 *
 * Whether a widget can be used right now (shown, switched on, not locked) is for the caller.
 */
import type { IrPlace, IrWidget } from "@gembarq/ir-types";
import type { FlowConfirmResult } from "./behaviors/input-flow.js";
import type { GembarqRuntime } from "./engine.js";
import type { RuntimeValue } from "./value.js";

/** Something that reached the app from outside, for a recorder ({@link GembarqRuntime.onInput}). */
export type OutsideInput =
  | { readonly kind: "widget"; readonly widget: number; readonly event: string; readonly binders: readonly RuntimeValue[] }
  /** Enter in an input of an input flow. */
  | { readonly kind: "confirm"; readonly widget: number }
  | { readonly kind: "scan" | "hotkey"; readonly value: RuntimeValue }
  /** A `Timer` of the app went off. */
  | { readonly kind: "timer" }
  /** The operator answered the popup: button `index`, a code, or let go of its button too early. */
  | { readonly kind: "popup"; readonly button: string }
  | { readonly kind: "popup_code"; readonly code: string }
  | { readonly kind: "popup_let_go" };

function write(rt: GembarqRuntime, place: IrPlace | undefined, value: RuntimeValue): void {
  if (place) rt.writeTwoWayBind(place, value);
}

/** Presses a `Button`. */
export function pressButton(rt: GembarqRuntime, widget: IrWidget): void {
  const epoch = rt.currentEpoch;
  rt.emitWidgetEvent(widget.id, "click", []);
  // The press may have opened another screen, where the same number is another widget.
  if (rt.currentEpoch === epoch && rt.inputFlowStep(widget.id)) rt.inputFlowConfirm(widget.id);
}

/**
 * Gives a `TextInput`, `NumberInput`, `Select` or `Toggle` a new value. `partial` is a text that
 * is still being composed (an input method), which must not finish a step.
 */
export function fillIn(rt: GembarqRuntime, widget: IrWidget, value: string | number | boolean, partial = false): void {
  const epoch = rt.currentEpoch;
  write(rt, widget.binds["bind"], value);
  if (rt.currentEpoch !== epoch) return;
  rt.emitWidgetEvent(widget.id, "changed", [value]);
  if (!partial && rt.currentEpoch === epoch) rt.inputFlowInput(widget.id);
}

/** Presses Enter in an input. A text or number field says so with `submit`; an input flow moves on. */
export function pressEnter(rt: GembarqRuntime, widget: IrWidget, value: string | number | boolean): FlowConfirmResult {
  const epoch = rt.currentEpoch;
  if (widget.kind === "TextInput" || widget.kind === "NumberInput") rt.emitWidgetEvent(widget.id, "submit", [value]);
  return rt.currentEpoch === epoch && rt.inputFlowStep(widget.id) ? rt.inputFlowConfirm(widget.id) : "ignored";
}

/** Opens the tab `key` of a `Tabs`. */
export function openTab(rt: GembarqRuntime, widget: IrWidget, key: string): void {
  const epoch = rt.currentEpoch;
  write(rt, widget.binds["active"], key);
  if (rt.currentEpoch === epoch) rt.emitWidgetEvent(widget.id, "changed", [key]);
}

/** Picks a file in a `FileField` or `FileList`. */
export function pickFile(rt: GembarqRuntime, widget: IrWidget, file: RuntimeValue): void {
  const epoch = rt.currentEpoch;
  write(rt, widget.binds["bind"], file);
  if (rt.currentEpoch === epoch) rt.emitWidgetEvent(widget.id, "picked", [file]);
}
