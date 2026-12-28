import type {
  IrApp,
  IrBehaviorScope,
  IrExpr,
  IrNumericKind,
  IrPattern,
  IrScopeRef,
} from "@gembarq/ir-types";
import type { Clock } from "./clock.js";
import { textFunction } from "./text-tools.js";
import {
  assertSafeInt,
  deepEqual,
  formatValue,
  isBuiltinEnumValue,
  isEnumValue,
  isFileValue,
  isRecordValue,
  isTaggedValue,
  makeTagged,
  readTaggedField,
  RuntimeFault,
  type RuntimeValue,
} from "./value.js";

/** Read-only environment required to evaluate any pure [`IrExpr`]. */
export interface EvalEnv {
  readonly ir: IrApp;
  readonly clock: Clock;
  readConfig(slot: number): RuntimeValue;
  readGlobal(slot: number): RuntimeValue;
  readLocal(slot: number): RuntimeValue;
  readBinder(name: string): RuntimeValue;
  readRow(): RuntimeValue;
  readBehaviorExpr(scope: IrBehaviorScope, behavior: number, prop: string): RuntimeValue;
  /** `lot.locked`: something a widget of the open screen tells (A-82). */
  readWidgetExpr(widget: number, prop: string): RuntimeValue;
  readLabelBusy(scope: IrScopeRef, handler: number): boolean;
  /**
   * Set for what is shown on the screen: a part of a text that cannot be worked out, such as a
   * division by zero, is reported here and shown as "–". Without it the fault is thrown.
   */
  onDisplayFault?(fault: unknown): void;
}

function displayPart(expr: IrExpr, env: EvalEnv): string {
  if (!env.onDisplayFault) return formatValue(evalExpr(expr, env));
  try {
    return formatValue(evalExpr(expr, env));
  } catch (fault) {
    env.onDisplayFault(fault);
    return "–";
  }
}

/** Evaluates a pure [`IrExpr`] deterministically against `env`. */
export function evalExpr(expr: IrExpr, env: EvalEnv): RuntimeValue {
  switch (expr.op) {
    case "null":
      return null;
    case "bool":
      return expr.value;
    case "int":
      return expr.value;
    case "float":
      return expr.value;
    case "string":
      return expr.value;
    case "duration_ms":
      return expr.ms;
    case "config":
      return env.readConfig(expr.slot);
    case "global":
      return env.readGlobal(expr.slot);
    case "local":
      return env.readLocal(expr.slot);
    case "binder":
      return env.readBinder(expr.name);
    case "row":
      return env.readRow();
    case "variant": {
      const edef = env.ir.enums[expr.enum_id];
      const vdef = edef?.variants[expr.variant];
      return {
        $kind: "enum",
        enumId: expr.enum_id,
        variant: expr.variant,
        name: vdef?.name ?? "",
        wire: vdef?.wire ?? "",
      };
    }
    case "builtin_variant":
      return {
        $kind: "builtin_enum",
        enumName: expr.enum_name,
        variant: expr.variant,
      };
    case "construct":
      return makeTagged(
        expr.ctor,
        expr.args.map((a) => evalExpr(a, env)),
      );
    case "sse_endpoint":
      return { $kind: "sse_endpoint", api: expr.api, endpoint: expr.endpoint };
    case "behavior_ref":
      // Only widgets take one, through `GembarqRuntime.folder` (A-60).
      return null;
    case "widget_ref":
      return expr.widget;
    case "behavior_expr":
      return env.readBehaviorExpr(expr.scope, expr.behavior, expr.prop);
    case "widget_expr":
      return env.readWidgetExpr(expr.widget, expr.prop);
    case "label_busy":
      return env.readLabelBusy(expr.scope, expr.handler);
    case "field": {
      const base = evalExpr(expr.base, env);
      if (base === null) return null;
      if (isFileValue(base)) {
        if (expr.field === "name") return base.handle.name;
        if (expr.field === "size") return base.handle.size;
        if (expr.field === "mime") return base.handle.mime ?? null;
        if (expr.field === "modified") return base.handle.modified === undefined ? null : new Date(base.handle.modified).toISOString();
        if (expr.field === "folder") return base.handle.folder ?? "";
        return null;
      }
      if (isTaggedValue(base)) {
        return readTaggedField(base, expr.field);
      }
      if (isRecordValue(base)) {
        return base[expr.field] ?? null;
      }
      return null;
    }
    case "index": {
      const base = evalExpr(expr.base, env);
      const idx = evalExpr(expr.index, env);
      if (Array.isArray(base) && typeof idx === "number") {
        if (idx < 0 || idx >= base.length) return null;
        return base[idx] ?? null;
      }
      if (isRecordValue(base) && typeof idx === "string") {
        return base[idx] ?? null;
      }
      return null;
    }
    case "list":
      return expr.items.map((item) => evalExpr(item, env));
    case "record": {
      const out: Record<string, RuntimeValue> = {};
      for (const [k, v] of Object.entries(expr.fields)) {
        out[k] = evalExpr(v, env);
      }
      return out;
    }
    case "un_op": {
      const operand = evalExpr(expr.expr, env);
      if (expr.operator === "not") {
        return !operand;
      }
      if (expr.operator === "-") {
        if (typeof operand !== "number") return 0;
        const negated = -operand;
        return Number.isInteger(operand) ? assertSafeInt(negated) : negated;
      }
      return operand;
    }
    case "bin_op":
      return evalBinOp(expr.operator, expr.lhs, expr.rhs, env, expr.numeric ?? null);
    case "coalesce": {
      const left = evalExpr(expr.lhs, env);
      if (left !== null && !(isTaggedValue(left) && left.ctor === "None")) {
        return left;
      }
      return evalExpr(expr.rhs, env);
    }
    case "if": {
      const cond = evalExpr(expr.cond, env);
      return cond ? evalExpr(expr.then_expr, env) : evalExpr(expr.else_expr, env);
    }
    case "match": {
      const scrutinee = evalExpr(expr.scrutinee, env);
      for (const arm of expr.arms) {
        const bindings = new Map<string, RuntimeValue>();
        if (matchPattern(arm.pat, scrutinee, bindings)) {
          const armEnv = extendEvalEnv(env, bindings);
          return evalExpr(arm.value, armEnv);
        }
      }
      throw new RuntimeFault("non_exhaustive_match", "Match expression did not match any arm");
    }
    case "interp": {
      let acc = "";
      for (const part of expr.parts) {
        if (part.part === "lit") {
          acc += part.text;
        } else {
          acc += displayPart(part.expr, env);
        }
      }
      return acc;
    }
    case "call_builtin":
      return evalBuiltin(
        expr.name,
        expr.args.map((a) => evalExpr(a, env)),
        env.clock,
      );
    case "await_endpoint":
    case "await_behavior":
    case "await_singleton":
      throw new RuntimeFault(
        "unexpected_await",
        `Await expression '${expr.op}' cannot be evaluated in a pure expression context`,
      );
  }
}

/** Creates a child [`EvalEnv`] shadowing lexical binders from `bindings`. */
export function extendEvalEnv(
  parent: EvalEnv,
  bindings: ReadonlyMap<string, RuntimeValue>,
): EvalEnv {
  if (bindings.size === 0) return parent;
  return {
    ir: parent.ir,
    clock: parent.clock,
    readConfig: (slot) => parent.readConfig(slot),
    readGlobal: (slot) => parent.readGlobal(slot),
    readLocal: (slot) => parent.readLocal(slot),
    readBinder: (name) => (bindings.has(name) ? bindings.get(name)! : parent.readBinder(name)),
    readRow: () => parent.readRow(),
    ...(parent.onDisplayFault ? { onDisplayFault: (f: unknown) => parent.onDisplayFault?.(f) } : {}),
    readBehaviorExpr: (scope, behavior, prop) => parent.readBehaviorExpr(scope, behavior, prop),
    readWidgetExpr: (widget, prop) => parent.readWidgetExpr(widget, prop),
    readLabelBusy: (scope, handler) => parent.readLabelBusy(scope, handler),
  };
}

/** Matches an [`IrPattern`] against `value`, populating `bindings` on success. */
export function matchPattern(
  pat: IrPattern,
  value: RuntimeValue,
  bindings: Map<string, RuntimeValue>,
): boolean {
  switch (pat.pat) {
    case "wildcard":
      return true;
    case "bind":
      bindings.set(pat.name, value);
      return true;
    case "null":
      return value === null || (isTaggedValue(value) && value.ctor === "None");
    case "bool":
      return value === pat.value;
    case "int":
      return value === pat.value;
    case "float":
      return value === pat.value;
    case "string":
      return value === pat.value;
    case "range":
      if (typeof value !== "number") return false;
      return pat.inclusive
        ? value >= pat.start && value <= pat.end
        : value >= pat.start && value < pat.end;
    case "or": {
      for (const sub of pat.patterns) {
        const subBindings = new Map<string, RuntimeValue>();
        if (matchPattern(sub, value, subBindings)) {
          for (const [k, v] of subBindings) {
            bindings.set(k, v);
          }
          return true;
        }
      }
      return false;
    }
    case "variant":
      return isEnumValue(value) && value.enumId === pat.enum_id && value.variant === pat.variant;
    case "builtin_variant":
      return (
        isBuiltinEnumValue(value) &&
        value.enumName === pat.enum_name &&
        value.variant === pat.variant
      );
    case "construct": {
      // Optional T? uses `null` for None and unwrapped value for Some(x).
      if (pat.ctor === "None" && pat.args.length === 0) {
        return value === null || (isTaggedValue(value) && value.ctor === "None");
      }
      if (pat.ctor === "Some" && pat.args.length === 1) {
        if (value === null) return false;
        if (isTaggedValue(value) && value.ctor === "None") return false;
        const inner =
          isTaggedValue(value) && value.ctor === "Some" ? (value.args[0] ?? null) : value;
        return matchPattern(pat.args[0]!, inner, bindings);
      }
      if (!isTaggedValue(value) || value.ctor !== pat.ctor) return false;
      if (value.args.length !== pat.args.length) return false;
      for (let i = 0; i < pat.args.length; i++) {
        if (!matchPattern(pat.args[i]!, value.args[i]!, bindings)) {
          return false;
        }
      }
      return true;
    }
  }
}

function evalBinOp(
  op: string,
  lhsExpr: IrExpr,
  rhsExpr: IrExpr,
  env: EvalEnv,
  numeric: IrNumericKind | null,
): RuntimeValue {
  // Short-circuit boolean operators.
  if (op === "and") {
    return Boolean(evalExpr(lhsExpr, env)) && Boolean(evalExpr(rhsExpr, env));
  }
  if (op === "or") {
    return Boolean(evalExpr(lhsExpr, env)) || Boolean(evalExpr(rhsExpr, env));
  }

  const lhs = evalExpr(lhsExpr, env);
  const rhs = evalExpr(rhsExpr, env);

  switch (op) {
    case "==":
      return deepEqual(lhs, rhs);
    case "!=":
      return !deepEqual(lhs, rhs);
    case "<":
      return typeof lhs === "number" && typeof rhs === "number"
        ? lhs < rhs
        : String(lhs) < String(rhs);
    case "<=":
      return typeof lhs === "number" && typeof rhs === "number"
        ? lhs <= rhs
        : String(lhs) <= String(rhs);
    case ">":
      return typeof lhs === "number" && typeof rhs === "number"
        ? lhs > rhs
        : String(lhs) > String(rhs);
    case ">=":
      return typeof lhs === "number" && typeof rhs === "number"
        ? lhs >= rhs
        : String(lhs) >= String(rhs);
    case "+":
      if (typeof lhs === "string" || typeof rhs === "string") {
        return formatValue(lhs) + formatValue(rhs);
      }
      if (Array.isArray(lhs) && Array.isArray(rhs)) {
        return [...lhs, ...rhs];
      }
      if (typeof lhs === "number" && typeof rhs === "number") {
        return arith(op, lhs, rhs, isIntArith(numeric, lhs, rhs));
      }
      return 0;
    case "-":
    case "*":
    case "/":
    case "%":
      if (typeof lhs === "number" && typeof rhs === "number") {
        return arith(op, lhs, rhs, isIntArith(numeric, lhs, rhs));
      }
      return 0;
    default:
      throw new RuntimeFault("unknown_op", `Unknown binary operator '${op}'`);
  }
}

/**
 * Decides Int vs Float semantics. The compiler tags arithmetic with its checked result type
 * because a JS number cannot tell `Float` `2.0` from `Int` `2`. Untagged IR (hand-written test
 * fixtures) falls back to inspecting the operand values.
 */
function isIntArith(numeric: IrNumericKind | null, lhs: number, rhs: number): boolean {
  if (numeric === "int") return true;
  if (numeric === "float") return false;
  return Number.isInteger(lhs) && Number.isInteger(rhs);
}

function arith(op: string, lhs: number, rhs: number, intArith: boolean): number {
  if ((op === "/" || op === "%") && rhs === 0) {
    throw new RuntimeFault("div_by_zero", op === "/" ? "Division by zero" : "Modulo by zero");
  }
  let res: number;
  switch (op) {
    case "+":
      res = lhs + rhs;
      break;
    case "-":
      res = lhs - rhs;
      break;
    case "*":
      res = lhs * rhs;
      break;
    case "/":
      res = intArith ? Math.trunc(lhs / rhs) : lhs / rhs;
      break;
    default:
      res = lhs % rhs;
  }
  return intArith ? assertSafeInt(res) : res;
}

const pad2 = (n: number): string => String(n).padStart(2, "0");

/** Formats `date` in the host's local time zone using `YYYY MM DD HH mm ss` tokens. */
export function formatLocalTime(date: Date, fmt: string): string {
  return fmt.replace(/YYYY|MM|DD|HH|mm|ss/g, (tok) => {
    switch (tok) {
      case "YYYY":
        return String(date.getFullYear());
      case "MM":
        return pad2(date.getMonth() + 1);
      case "DD":
        return pad2(date.getDate());
      case "HH":
        return pad2(date.getHours());
      case "mm":
        return pad2(date.getMinutes());
      default:
        return pad2(date.getSeconds());
    }
  });
}

function evalBuiltin(name: string, args: readonly RuntimeValue[], clock: Clock): RuntimeValue {
  switch (name) {
    case "len": {
      const target = args[0];
      if (typeof target === "string" || Array.isArray(target)) return target.length;
      if (target && isRecordValue(target)) return Object.keys(target).length;
      return 0;
    }
    case "trim":
      return typeof args[0] === "string" ? args[0].trim() : "";
    case "lower":
      return typeof args[0] === "string" ? args[0].toLowerCase() : "";
    case "upper":
      return typeof args[0] === "string" ? args[0].toUpperCase() : "";
    case "contains": {
      const hay = args[0];
      const needle = args[1];
      if (typeof hay === "string" && typeof needle === "string") return hay.includes(needle);
      if (Array.isArray(hay) && needle !== undefined) {
        return hay.some((item) => deepEqual(item, needle));
      }
      return false;
    }
    case "starts_with":
      return typeof args[0] === "string" && typeof args[1] === "string"
        ? args[0].startsWith(args[1])
        : false;
    case "ends_with":
      return typeof args[0] === "string" && typeof args[1] === "string"
        ? args[0].endsWith(args[1])
        : false;
    case "concat":
      if (Array.isArray(args[0]) && Array.isArray(args[1])) {
        return [...args[0], ...args[1]];
      }
      return formatValue(args[0] ?? "") + formatValue(args[1] ?? "");
    case "append":
      if (Array.isArray(args[0]) && args[1] !== undefined) {
        return [...args[0], args[1]];
      }
      return [];
    case "slice": {
      const target = args[0];
      const start = typeof args[1] === "number" ? args[1] : 0;
      const end = typeof args[2] === "number" ? args[2] : undefined;
      if (Array.isArray(target)) return target.slice(start, end);
      if (typeof target === "string") return target.slice(start, end);
      return [];
    }
    case "min":
      return typeof args[0] === "number" && typeof args[1] === "number"
        ? Math.min(args[0], args[1])
        : 0;
    case "max":
      return typeof args[0] === "number" && typeof args[1] === "number"
        ? Math.max(args[0], args[1])
        : 0;
    case "abs":
      return typeof args[0] === "number" ? Math.abs(args[0]) : 0;
    case "round":
      return typeof args[0] === "number" ? Math.round(args[0]) : 0;
    case "trunc":
      return typeof args[0] === "number" ? Math.trunc(args[0]) : 0;
    case "floor":
      return typeof args[0] === "number" ? Math.floor(args[0]) : 0;
    case "ceil":
      return typeof args[0] === "number" ? Math.ceil(args[0]) : 0;
    case "to_string":
      return formatValue(args[0] ?? null);
    case "parse_int": {
      if (typeof args[0] !== "string") return null;
      const trimmed = args[0].trim();
      if (!/^-?\d+$/.test(trimmed)) return null;
      const n = Number(trimmed);
      return Number.isSafeInteger(n) ? n : null;
    }
    case "parse_float": {
      if (typeof args[0] !== "string") return null;
      const n = Number(args[0].trim());
      return Number.isFinite(n) ? n : null;
    }
    case "now":
      return new Date(clock.now()).toISOString();
    case "format_time": {
      // RFC-001 §6.1: Timestamps are UTC instants displayed in the PC's local time zone.
      const ts = args[0];
      const fmt = typeof args[1] === "string" ? args[1] : "HH:mm:ss";
      const date = typeof ts === "string" || typeof ts === "number" ? new Date(ts) : null;
      if (!date || Number.isNaN(date.getTime())) return typeof ts === "string" ? ts : "";
      return formatLocalTime(date, fmt);
    }
    case "json.get": {
      const obj = args[0];
      const key = args[1];
      if (obj && isRecordValue(obj) && typeof key === "string") {
        return key in obj ? obj[key]! : null;
      }
      return null;
    }
    case "json.as_string":
      return typeof args[0] === "string" ? args[0] : null;
    case "json.as_int":
      return typeof args[0] === "number" && Number.isSafeInteger(args[0]) ? args[0] : null;
    case "json.as_float":
      return typeof args[0] === "number" && Number.isFinite(args[0]) ? args[0] : null;
    case "json.as_bool":
      return typeof args[0] === "boolean" ? args[0] : null;
    case "json.as_list":
      return Array.isArray(args[0]) ? args[0] : null;
    default: {
      const v = textFunction(name, args);
      if (v === undefined) throw new RuntimeFault("unknown_builtin", `Unknown built-in function '${name}'`);
      return v;
    }
  }
}
