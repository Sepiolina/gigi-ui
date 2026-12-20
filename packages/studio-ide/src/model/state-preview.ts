import type { IrApp, IrPlace, IrTy } from "@gembarq/ir-types";
import { decodeWireValue, encodeWireValue, type RuntimeValue } from "@gembarq/runtime-core";

/** How the state-preview panel edits a field. */
export type PreviewControl =
  | { readonly kind: "bool" }
  | { readonly kind: "enum"; readonly variants: readonly string[] }
  | { readonly kind: "number"; readonly int: boolean }
  | { readonly kind: "string" }
  /** Anything else is edited as wire JSON (lists, records, durations, …). */
  | { readonly kind: "json" };

/** A `local` or `global` field the author can override in the canvas (RFC-001 §8.1). */
export interface PreviewField {
  /** `local.phase`, `global.operator_name`. */
  readonly key: string;
  readonly name: string;
  readonly scope: "local" | "global";
  readonly place: IrPlace;
  readonly ty: IrTy;
  readonly optional: boolean;
  readonly control: PreviewControl;
}

function control(ty: IrTy, ir: IrApp): PreviewControl {
  switch (ty.k) {
    case "bool":
      return { kind: "bool" };
    case "int":
    case "float":
      return { kind: "number", int: ty.k === "int" };
    case "string":
      return { kind: "string" };
    case "enum":
      return { kind: "enum", variants: ir.enums[ty.id]?.variants.map((v) => v.name) ?? [] };
    default:
      return { kind: "json" };
  }
}

/** The station's locals, then the globals, in declaration order. */
export function previewFields(ir: IrApp, station: string): PreviewField[] {
  const st = ir.stations.find((s) => s.name === station);
  const field = (scope: "local" | "global", f: { name: string; slot: number; ty: IrTy }): PreviewField => {
    const optional = f.ty.k === "opt";
    const inner = f.ty.k === "opt" ? f.ty.of : f.ty;
    return {
      key: `${scope}.${f.name}`,
      name: f.name,
      scope,
      place: { scope, slot: f.slot, fields: [] } as IrPlace,
      ty: f.ty,
      optional,
      control: control(inner, ir),
    };
  };
  return [...(st?.locals ?? []).map((f) => field("local", f)), ...ir.globals.map((f) => field("global", f))];
}

/** A value as the panel shows it: wire JSON (enums by variant name, `none` as `null`). */
export function toWire(value: RuntimeValue, field: PreviewField, ir: IrApp): unknown {
  if (value !== null && typeof value === "object" && "$kind" in value && value.$kind === "enum") return value.name;
  return encodeWireValue(value, field.ty, ir, null);
}

/** Decodes a panel value back to a runtime value, or explains why it does not fit the type. */
export function fromWire(
  raw: unknown,
  field: PreviewField,
  ir: IrApp,
): { ok: true; value: RuntimeValue } | { ok: false; message: string } {
  return decodeWireValue(raw, field.ty, ir, null, field.key);
}
