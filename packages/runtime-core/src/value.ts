import type { FileHandle, HttpErrorValue, SaveOutcome } from "@gembarq/host-bridge";
import type { IrApp, IrTy } from "@gembarq/ir-types";

/** 53-bit safe integer bounds (RFC-001 D-24). */
export const MAX_SAFE_INT = 9_007_199_254_740_991;
export const MIN_SAFE_INT = -9_007_199_254_740_991;

/** User-declared enum value with both DSL name and wire representation. */
export interface EnumValue {
  readonly $kind: "enum";
  readonly enumId: number;
  readonly variant: number;
  readonly name: string;
  readonly wire: string;
}

/** Built-in enum value (`Tone.Success`, `Key.F9`, `Cue.Pass`, `Variant.Primary`, `Size.Giant`). */
export interface BuiltinEnumValue {
  readonly $kind: "builtin_enum";
  readonly enumName: string;
  readonly variant: string;
}

/** Tagged constructor value (`Ok`, `Err`, `Some`, `None`, `Status`, `Timeout`, `Saved`, …). */
export interface TaggedValue {
  readonly $kind: "tagged";
  readonly ctor: string;
  readonly args: readonly RuntimeValue[];
}

/** Opaque file handle value carried in station-local state or action arguments. */
export interface FileValue {
  readonly $kind: "file";
  readonly handle: FileHandle;
}

/** Reference to an SSE endpoint passed as `HttpStream.source`. */
export interface SseEndpointValue {
  readonly $kind: "sse_endpoint";
  readonly api: number;
  readonly endpoint: number;
}

/** Canonical value domain of `@gembarq/runtime-core`. */
export type RuntimeValue =
  | null
  | boolean
  | number
  | string
  | EnumValue
  | BuiltinEnumValue
  | TaggedValue
  | FileValue
  | SseEndpointValue
  | readonly RuntimeValue[]
  | { readonly [key: string]: RuntimeValue };

/** Runtime fault error raised by divide-by-zero, Int overflow, or change cascade limit (RFC-001 §9.5). */
export class RuntimeFault extends Error {
  readonly kind: string;

  constructor(kind: string, message: string) {
    super(message);
    this.name = "RuntimeFault";
    this.kind = kind;
  }
}

export function isEnumValue(v: RuntimeValue): v is EnumValue {
  return typeof v === "object" && v !== null && !Array.isArray(v) && "$kind" in v && v.$kind === "enum";
}

export function isBuiltinEnumValue(v: RuntimeValue): v is BuiltinEnumValue {
  return (
    typeof v === "object" &&
    v !== null &&
    !Array.isArray(v) &&
    "$kind" in v &&
    v.$kind === "builtin_enum"
  );
}

export function isTaggedValue(v: RuntimeValue): v is TaggedValue {
  return typeof v === "object" && v !== null && !Array.isArray(v) && "$kind" in v && v.$kind === "tagged";
}

export function isFileValue(v: RuntimeValue): v is FileValue {
  return typeof v === "object" && v !== null && !Array.isArray(v) && "$kind" in v && v.$kind === "file";
}

export function isSseEndpointValue(v: RuntimeValue): v is SseEndpointValue {
  return (
    typeof v === "object" &&
    v !== null &&
    !Array.isArray(v) &&
    "$kind" in v &&
    v.$kind === "sse_endpoint"
  );
}

export function isRecordValue(v: RuntimeValue): v is { readonly [key: string]: RuntimeValue } {
  return typeof v === "object" && v !== null && !Array.isArray(v) && !("$kind" in v);
}

export function makeTagged(ctor: string, args: readonly RuntimeValue[] = []): TaggedValue {
  return { $kind: "tagged", ctor, args };
}

export function makeOk(value: RuntimeValue): TaggedValue {
  return makeTagged("Ok", [value]);
}

export function makeErr(error: RuntimeValue): TaggedValue {
  return makeTagged("Err", [error]);
}

export function makeFileValue(handle: FileHandle): FileValue {
  return { $kind: "file", handle };
}

/** Converts a `HostBridge` [`HttpErrorValue`] into a DSL `HttpError` [`TaggedValue`]. */
export function httpErrorToValue(err: HttpErrorValue): TaggedValue {
  switch (err.tag) {
    case "Status":
      return makeTagged("Status", [err.code, err.body]);
    case "Timeout":
      return makeTagged("Timeout", []);
    case "Network":
      return makeTagged("Network", [err.message]);
    case "Decode":
      return makeTagged("Decode", [err.message]);
    case "Denied":
      return makeTagged("Denied", [err.message]);
  }
}

/** Converts a `HostBridge` [`SaveOutcome`] into a DSL `SaveOutcome` [`TaggedValue`]. */
export function saveOutcomeToValue(outcome: SaveOutcome): TaggedValue {
  if (outcome.tag === "Saved") {
    return makeTagged("Saved", [outcome.name]);
  }
  return makeTagged("Cancelled", []);
}

/** Structural equality over all [`RuntimeValue`]s. */
export function deepEqual(a: RuntimeValue, b: RuntimeValue): boolean {
  if (a === b) return true;
  if (a === null || b === null) return false;
  if (typeof a !== typeof b) return false;
  if (typeof a !== "object" || typeof b !== "object") return false;

  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i]!, b[i]!)) return false;
    }
    return true;
  }

  if (isEnumValue(a) || isEnumValue(b)) {
    return isEnumValue(a) && isEnumValue(b) && a.enumId === b.enumId && a.variant === b.variant;
  }
  if (isBuiltinEnumValue(a) || isBuiltinEnumValue(b)) {
    return (
      isBuiltinEnumValue(a) &&
      isBuiltinEnumValue(b) &&
      a.enumName === b.enumName &&
      a.variant === b.variant
    );
  }
  if (isTaggedValue(a) || isTaggedValue(b)) {
    if (!isTaggedValue(a) || !isTaggedValue(b)) return false;
    if (a.ctor !== b.ctor || a.args.length !== b.args.length) return false;
    for (let i = 0; i < a.args.length; i++) {
      if (!deepEqual(a.args[i]!, b.args[i]!)) return false;
    }
    return true;
  }
  if (isFileValue(a) || isFileValue(b)) {
    return isFileValue(a) && isFileValue(b) && a.handle.id === b.handle.id;
  }
  if (isSseEndpointValue(a) || isSseEndpointValue(b)) {
    return (
      isSseEndpointValue(a) &&
      isSseEndpointValue(b) &&
      a.api === b.api &&
      a.endpoint === b.endpoint
    );
  }

  const ra = a as Record<string, RuntimeValue>;
  const rb = b as Record<string, RuntimeValue>;
  const keysA = Object.keys(ra);
  const keysB = Object.keys(rb);
  if (keysA.length !== keysB.length) return false;
  for (const k of keysA) {
    if (!(k in rb)) return false;
    if (!deepEqual(ra[k]!, rb[k]!)) return false;
  }
  return true;
}

/** Deep-clones a [`RuntimeValue`] to preserve value semantics across mutations and snapshots. */
/**
 * Whether a kept value still fits a field after an edit (A-41): same primitive type, same enum,
 * same record keys. `null` fits anything (an empty optional on either side).
 */
export function sameShape(a: RuntimeValue, b: RuntimeValue): boolean {
  if (a === null || b === null) return true;
  if (typeof a !== typeof b) return false;
  if (typeof a !== "object") return true;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b)) return false;
    return a.length === 0 || b.length === 0 || sameShape(a[0]!, b[0]!);
  }
  const kindOf = (v: object): unknown => ("$kind" in v ? v.$kind : null);
  const ka = kindOf(a);
  const kb = kindOf(b as object);
  if (ka !== kb) return false;
  if (isEnumValue(a)) return a.enumId === (b as EnumValue).enumId;
  if (isBuiltinEnumValue(a)) return a.enumName === (b as BuiltinEnumValue).enumName;
  if (ka !== null) return true;
  const ra = a as Record<string, RuntimeValue>;
  const rb = b as Record<string, RuntimeValue>;
  const keys = Object.keys(ra);
  if (keys.length !== Object.keys(rb).length) return false;
  return keys.every((k) => k in rb && sameShape(ra[k]!, rb[k]!));
}

export function deepClone(v: RuntimeValue): RuntimeValue {
  if (v === null || typeof v !== "object") return v;
  if (Array.isArray(v)) {
    return v.map((item) => deepClone(item));
  }
  if (isEnumValue(v) || isBuiltinEnumValue(v) || isSseEndpointValue(v)) {
    return { ...v };
  }
  if (isFileValue(v)) {
    return { $kind: "file", handle: { ...v.handle } };
  }
  if (isTaggedValue(v)) {
    return { $kind: "tagged", ctor: v.ctor, args: v.args.map((a) => deepClone(a)) };
  }
  const out: Record<string, RuntimeValue> = {};
  for (const [k, val] of Object.entries(v as Record<string, RuntimeValue>)) {
    out[k] = deepClone(val);
  }
  return out;
}

/** Formats a [`RuntimeValue`] for string interpolation `{expr}`. */
export function formatValue(v: RuntimeValue): string {
  if (v === null) return "none";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  if (isEnumValue(v)) return v.name;
  if (isBuiltinEnumValue(v)) return v.variant;
  if (isFileValue(v)) return v.handle.name;
  if (isTaggedValue(v)) {
    if (v.args.length === 0) return v.ctor;
    return `${v.ctor}(${v.args.map(formatValue).join(", ")})`;
  }
  if (Array.isArray(v)) {
    return `[${v.map(formatValue).join(", ")}]`;
  }
  return JSON.stringify(v);
}

/** What the common HTTP statuses mean, in plain words. */
export const HTTP_STATUS_WORDS: Readonly<Record<number, string>> = {
  400: "the request was not accepted",
  401: "not signed in",
  403: "not allowed",
  404: "not found",
  409: "already there",
  412: "changed by somebody else",
  422: "the data is not correct",
  429: "too many requests",
  500: "server problem",
  502: "server not available",
  503: "server busy",
  504: "server not available",
};

/** Longest server text shown to an operator as it is. */
const MAX_SERVER_TEXT = 200;

/**
 * The sentence in a refusal's body that is fit to show an operator: a short plain text, or the
 * message of a JSON error object. `null` for anything else, such as an HTML error page.
 */
function serverSentence(body: string): string | null {
  const text = body.trim();
  let found: unknown = text;
  if (/^[[{"]/.test(text)) {
    try {
      found = JSON.parse(text);
    } catch {
      return null;
    }
    if (typeof found === "object" && found !== null) {
      const obj = found as Record<string, unknown>;
      const inner = typeof obj["error"] === "object" && obj["error"] !== null ? (obj["error"] as Record<string, unknown>) : {};
      found = [obj["message"], obj["detail"], inner["message"], obj["error_description"], obj["title"], obj["error"]].find(
        (v) => typeof v === "string" && v.trim() !== "",
      );
    }
  }
  if (typeof found !== "string") return null;
  const s = found.trim();
  return s === "" || s === "null" || s.startsWith("<") || s.includes("\n") || s.length > MAX_SERVER_TEXT ? null : s;
}

/**
 * The `.message` of a built-in `HttpError` / `FileError` value: one short sentence an operator can
 * read (A-48). The details stay in the value (`Status(code, body)`, `Network(msg)`, `Decode(msg)`)
 * and, for network and decode problems, in the log.
 */
export function readTaggedField(v: TaggedValue, field: string): RuntimeValue {
  if (field === "message") {
    switch (v.ctor) {
      case "Status": {
        const code = v.args[0];
        const body = v.args[1];
        const said = typeof body === "string" ? serverSentence(body) : null;
        if (said !== null) return said;
        const words = HTTP_STATUS_WORDS[Number(code)];
        return `The server answered ${String(code ?? "")}${words ? ` (${words})` : ""}`;
      }
      case "Timeout":
        return "The server took too long to answer";
      case "Network":
        return "No connection to the server";
      case "Decode":
        return "The server's answer could not be read";
      case "Denied":
      case "NotFound":
      case "Permission":
      case "Io":
      case "TooLarge":
        return typeof v.args[0] === "string" ? v.args[0] : v.ctor;
      default:
        return v.ctor;
    }
  }
  if (field === "code" && v.ctor === "Status") {
    return v.args[0] ?? null;
  }
  if (field === "body" && v.ctor === "Status") {
    return v.args[1] ?? "";
  }
  return null;
}

/** Ensures an integer result is finite and within the 53-bit safe integer range (RFC-001 D-24). */
export function assertSafeInt(n: number): number {
  if (!Number.isFinite(n) || n > MAX_SAFE_INT || n < MIN_SAFE_INT) {
    throw new RuntimeFault("int_overflow", `Integer value ${n} exceeds 53-bit safe range`);
  }
  return Math.trunc(n);
}

/** Converts a snake_case name to camelCase, PascalCase or kebab-case when `api.json_case` is configured. */
export function applyJsonCase(name: string, jsonCase: string | null | undefined): string {
  if (!jsonCase || jsonCase === "snake") return name;
  const parts = name.split("_").filter((p) => p.length > 0);
  if (parts.length === 0) return name;
  if (jsonCase === "camel") {
    return (
      parts[0]! +
      parts
        .slice(1)
        .map((p) => p.charAt(0).toUpperCase() + p.slice(1))
        .join("")
    );
  }
  if (jsonCase === "pascal") {
    return parts.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join("");
  }
  if (jsonCase === "kebab") {
    return parts.join("-");
  }
  return name;
}

/** Typed wire JSON decoding against an IR type (RFC-001 §10.4, D-24). */
export function decodeWireValue(
  raw: unknown,
  ty: IrTy,
  ir: IrApp,
  jsonCase: string | null | undefined,
  path = "$",
): { readonly ok: true; readonly value: RuntimeValue } | { readonly ok: false; readonly message: string } {
  switch (ty.k) {
    case "unit":
      return { ok: true, value: null };
    case "bool":
      if (typeof raw === "boolean") return { ok: true, value: raw };
      return { ok: false, message: `${path}: expected Bool, got ${typeof raw}` };
    case "int":
      if (
        typeof raw === "number" &&
        Number.isInteger(raw) &&
        raw >= MIN_SAFE_INT &&
        raw <= MAX_SAFE_INT
      ) {
        return { ok: true, value: raw };
      }
      return {
        ok: false,
        message: `${path}: expected 53-bit safe Int, got ${JSON.stringify(raw)}`,
      };
    case "float":
      if (typeof raw === "number" && Number.isFinite(raw)) {
        return { ok: true, value: raw };
      }
      return { ok: false, message: `${path}: expected Float, got ${JSON.stringify(raw)}` };
    case "timestamp": {
      // RFC-001 §6.1: decode from RFC 3339 strings or integer epoch ms. Normalized to a canonical
      // UTC RFC 3339 string so that ordering comparisons work regardless of the sender's offset.
      const ms =
        typeof raw === "string"
          ? Date.parse(raw)
          : typeof raw === "number" && Number.isSafeInteger(raw)
            ? raw
            : Number.NaN;
      const date = new Date(ms);
      if (!Number.isNaN(date.getTime())) return { ok: true, value: date.toISOString() };
      return {
        ok: false,
        message: `${path}: expected Timestamp (RFC 3339 or epoch ms), got ${JSON.stringify(raw)}`,
      };
    }
    case "string":
      if (typeof raw === "string") return { ok: true, value: raw };
      return { ok: false, message: `${path}: expected String, got ${typeof raw}` };
    case "duration":
      if (typeof raw === "number" && Number.isFinite(raw) && raw >= 0) {
        return { ok: true, value: raw };
      }
      return { ok: false, message: `${path}: expected Duration (ms), got ${JSON.stringify(raw)}` };
    case "bytes":
      if (typeof raw === "string") return { ok: true, value: raw };
      return { ok: false, message: `${path}: expected Bytes, got ${typeof raw}` };
    case "file":
      if (
        typeof raw === "object" &&
        raw !== null &&
        "id" in raw &&
        typeof (raw as { id: unknown }).id === "string" &&
        "name" in raw &&
        typeof (raw as { name: unknown }).name === "string"
      ) {
        return { ok: true, value: makeFileValue(raw as FileHandle) };
      }
      return { ok: false, message: `${path}: expected FileHandle` };
    case "json":
      return { ok: true, value: jsonToRuntimeValue(raw) };
    case "opt":
      if (raw === null || raw === undefined) return { ok: true, value: null };
      return decodeWireValue(raw, ty.of, ir, jsonCase, path);
    case "list": {
      if (!Array.isArray(raw)) {
        return { ok: false, message: `${path}: expected List, got ${typeof raw}` };
      }
      const items: RuntimeValue[] = [];
      for (let i = 0; i < raw.length; i++) {
        const res = decodeWireValue(raw[i], ty.of, ir, jsonCase, `${path}[${i}]`);
        if (!res.ok) return res;
        items.push(res.value);
      }
      return { ok: true, value: items };
    }
    case "map": {
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        return { ok: false, message: `${path}: expected Map object` };
      }
      const out: Record<string, RuntimeValue> = {};
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        const res = decodeWireValue(v, ty.value, ir, jsonCase, `${path}.${k}`);
        if (!res.ok) return res;
        out[k] = res.value;
      }
      return { ok: true, value: out };
    }
    case "enum": {
      const def = ir.enums[ty.id];
      if (!def) return { ok: false, message: `${path}: unknown enum id ${ty.id}` };
      if (typeof raw !== "string") {
        return { ok: false, message: `${path}: expected string for enum ${def.name}` };
      }
      const idx = def.variants.findIndex((v) => v.wire === raw || v.name === raw);
      if (idx < 0) {
        return {
          ok: false,
          message: `${path}: invalid variant ${JSON.stringify(raw)} for enum ${def.name}`,
        };
      }
      const variant = def.variants[idx]!;
      return {
        ok: true,
        value: {
          $kind: "enum",
          enumId: ty.id,
          variant: idx,
          name: variant.name,
          wire: variant.wire,
        },
      };
    }
    case "builtin_enum":
      if (typeof raw !== "string") {
        return { ok: false, message: `${path}: expected string for ${ty.name}` };
      }
      return {
        ok: true,
        value: { $kind: "builtin_enum", enumName: ty.name, variant: raw },
      };
    case "type_ref": {
      const decl = ir.types[ty.id];
      if (!decl) return { ok: false, message: `${path}: unknown type id ${ty.id}` };
      return decodeWireValue(raw, decl.ty, ir, jsonCase, path);
    }
    case "record": {
      if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
        return { ok: false, message: `${path}: expected object` };
      }
      const obj = raw as Record<string, unknown>;
      const out: Record<string, RuntimeValue> = {};
      for (const field of ty.fields) {
        const wireKey =
          field.wire !== field.name ? field.wire : applyJsonCase(field.name, jsonCase);
        // Accept explicit wire key, cased key, or exact DSL field name for resilience.
        const candidate =
          wireKey in obj ? obj[wireKey] : field.name in obj ? obj[field.name] : undefined;
        if (candidate === undefined && field.ty.k !== "opt") {
          return {
            ok: false,
            message: `${path}.${wireKey}: missing required field`,
          };
        }
        const res = decodeWireValue(candidate, field.ty, ir, jsonCase, `${path}.${wireKey}`);
        if (!res.ok) return res;
        out[field.name] = res.value;
      }
      return { ok: true, value: out };
    }
    case "result":
      return { ok: true, value: jsonToRuntimeValue(raw) };
  }
}

/**
 * A plain value as a server reads it in an address, a header or a form: like [`formatValue`], with
 * the server's own word for an enum value (A-64).
 */
export function wireText(v: RuntimeValue): string {
  if (isEnumValue(v)) return v.wire;
  if (Array.isArray(v)) return v.map(wireText).join(",");
  return formatValue(v);
}

/**
 * Encodes a [`RuntimeValue`] into wire JSON applying enum wire strings and `json_case`. With
 * `omitNone`, empty fields of records are left out instead of written as `null` (A-64).
 */
export function encodeWireValue(
  val: RuntimeValue,
  ty: IrTy,
  ir: IrApp,
  jsonCase: string | null | undefined,
  omitNone = false,
): unknown {
  if (val === null) return null;
  if (ty.k === "opt") {
    return encodeWireValue(val, ty.of, ir, jsonCase, omitNone);
  }
  if (ty.k === "type_ref") {
    const decl = ir.types[ty.id];
    return decl ? encodeWireValue(val, decl.ty, ir, jsonCase, omitNone) : runtimeToPlainJson(val);
  }
  if (ty.k === "enum" && isEnumValue(val)) {
    return val.wire;
  }
  if (ty.k === "list" && Array.isArray(val)) {
    return val.map((item) => encodeWireValue(item, ty.of, ir, jsonCase, omitNone));
  }
  if (ty.k === "record" && isRecordValue(val)) {
    const out: Record<string, unknown> = {};
    for (const field of ty.fields) {
      const fieldVal = val[field.name] ?? null;
      if (omitNone && fieldVal === null) continue;
      const wireKey =
        field.wire !== field.name ? field.wire : applyJsonCase(field.name, jsonCase);
      out[wireKey] = encodeWireValue(fieldVal, field.ty, ir, jsonCase, omitNone);
    }
    return out;
  }
  return runtimeToPlainJson(val);
}

function jsonToRuntimeValue(raw: unknown): RuntimeValue {
  if (raw === null || raw === undefined) return null;
  if (typeof raw === "boolean" || typeof raw === "number" || typeof raw === "string") return raw;
  if (Array.isArray(raw)) return raw.map(jsonToRuntimeValue);
  if (typeof raw === "object") {
    const out: Record<string, RuntimeValue> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      out[k] = jsonToRuntimeValue(v);
    }
    return out;
  }
  return String(raw);
}

function runtimeToPlainJson(val: RuntimeValue): unknown {
  if (val === null || typeof val !== "object") return val;
  if (Array.isArray(val)) return val.map(runtimeToPlainJson);
  if (isEnumValue(val)) return val.wire;
  if (isBuiltinEnumValue(val)) return val.variant;
  if (isFileValue(val)) return val.handle;
  if (isTaggedValue(val)) {
    return { ctor: val.ctor, args: val.args.map(runtimeToPlainJson) };
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(val as Record<string, RuntimeValue>)) {
    out[k] = runtimeToPlainJson(v);
  }
  return out;
}
