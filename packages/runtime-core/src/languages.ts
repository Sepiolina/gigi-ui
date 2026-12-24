/**
 * The language of a running app (A-68). Values stay in the language the app is written in, so
 * conditions, requests and logs are the same for everybody; a text is translated only on its way
 * to the screen. That is why what is shown is worked out here and not by `evalExpr`.
 */
import type { IrApp, IrExpr, IrLanguage } from "@gembarq/ir-types";
import { BUILTIN_LANGUAGES, builtinMessage, builtinText, type BuiltinText } from "./builtin-texts.js";
import { evalExpr, extendEvalEnv, matchPattern, type EvalEnv } from "./eval.js";
import { formatValue, isBuiltinEnumValue, isEnumValue, isRecordValue, isTaggedValue, RuntimeFault, type RuntimeValue } from "./value.js";

/**
 * The best of `offered` for `wanted`: the same code, else the same language of another region
 * (`th-TH` fits `th`, `pt` fits `pt-BR`), else `null`.
 */
export function matchLanguage(wanted: string, offered: readonly string[]): string | null {
  const code = (s: string): string => s.trim().replaceAll("_", "-").toLowerCase();
  const base = (s: string): string => code(s).split("-")[0]!;
  return offered.find((o) => code(o) === code(wanted)) ?? offered.find((o) => code(o) === base(wanted)) ?? offered.find((o) => base(o) === base(wanted)) ?? null;
}

/** Name of a language in that language (`ไทย`, `English`), or its code. */
export function languageName(code: string): string {
  try {
    const name = new Intl.DisplayNames([code], { type: "language" }).of(code) ?? code;
    return name.slice(0, 1).toLocaleUpperCase(code) + name.slice(1);
  } catch {
    return code;
  }
}

/** The languages of one app, and the one that is shown. */
export class AppLanguages {
  /** The one the app is written in, then the ones it is translated into. */
  readonly all: readonly string[];
  private readonly languages: readonly IrLanguage[];
  private now: string;
  private own: string;
  private texts: IrLanguage | undefined;

  constructor(
    ir: IrApp,
    /** What this PC asks for (`language` in `instancer.toml`). */
    private readonly wanted?: string,
  ) {
    const main = ir.app.language ?? "en";
    const translated = ir.languages ?? [];
    this.languages = translated;
    this.all = [main, ...translated.map((l) => l.code)];
    this.now = this.own = main;
    this.set((wanted !== undefined ? matchLanguage(wanted, this.all) : null) ?? main);
  }

  /** The language of the app's texts. */
  get current(): string {
    return this.now;
  }

  /** Shows another language. `false` when the app does not have it. */
  set(code: string): boolean {
    if (!this.all.includes(code)) return false;
    this.now = code;
    this.texts = this.languages.find((l) => l.code === code);
    // An app without translations cannot follow the PC, but Gembarq's own texts can.
    const own = this.languages.length === 0 ? (this.wanted ?? code) : code;
    this.own = matchLanguage(own, BUILTIN_LANGUAGES) ?? "en";
    return true;
  }

  /** A text of Gembarq itself. */
  say(text: BuiltinText, values: readonly (string | number)[]): string {
    return builtinText(this.own, text, values);
  }

  /** A finished text: one of the app, a word of its server that has a translation, or a message. */
  text(text: string): string {
    const t = this.texts?.texts;
    if (t && Object.hasOwn(t, text)) return t[text]!;
    return builtinMessage(this.own, text) ?? text;
  }

  /** Every text in a value: a list of options, the rows of a `KeyValue`. */
  value(v: RuntimeValue): RuntimeValue {
    if (typeof v === "string") return this.text(v);
    if (Array.isArray(v)) return v.map((x) => this.value(x));
    if (isEnumValue(v)) {
      const plain = formatValue(v);
      const text = this.text(plain);
      return text === plain ? v : text;
    }
    if (v !== null && isRecordValue(v) && !isBuiltinEnumValue(v) && !isTaggedValue(v)) {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, this.value(x)]));
    }
    return v;
  }

  /** Works out what `expr` shows. */
  eval(expr: IrExpr, env: EvalEnv): RuntimeValue {
    switch (expr.op) {
      case "interp": {
        const values: string[] = [];
        const plain = expr.parts.map((p) => {
          if (p.part === "lit") return p.text;
          const v = this.part(p.expr, env);
          values.push(v);
          return v;
        });
        const template = expr.key != null ? this.texts?.templates[expr.key] : undefined;
        return template ? template.map((p) => (p.part === "lit" ? p.text : (values[p.index] ?? ""))).join("") : plain.join("");
      }
      case "if":
        return this.eval(evalExpr(expr.cond, env) ? expr.then_expr : expr.else_expr, env);
      case "match": {
        const scrutinee = evalExpr(expr.scrutinee, env);
        for (const arm of expr.arms) {
          const bindings = new Map<string, RuntimeValue>();
          if (matchPattern(arm.pat, scrutinee, bindings)) return this.eval(arm.value, extendEvalEnv(env, bindings));
        }
        throw new RuntimeFault("non_exhaustive_match", "Match expression did not match any arm");
      }
      case "coalesce": {
        const left = evalExpr(expr.lhs, env);
        const none = left === null || (isTaggedValue(left) && left.ctor === "None");
        return this.eval(none ? expr.rhs : expr.lhs, env);
      }
      case "bin_op": {
        const v = evalExpr(expr, env);
        if (expr.operator !== "+" || typeof v !== "string") return this.value(v);
        return formatValue(this.eval(expr.lhs, env)) + formatValue(this.eval(expr.rhs, env));
      }
      case "list":
        return expr.items.map((i) => this.eval(i, env));
      case "record":
        return Object.fromEntries(Object.entries(expr.fields).map(([k, v]) => [k, this.eval(v, env)]));
      default:
        return this.value(evalExpr(expr, env));
    }
  }

  private part(expr: IrExpr, env: EvalEnv): string {
    if (!env.onDisplayFault) return formatValue(this.eval(expr, env));
    try {
      return formatValue(this.eval(expr, env));
    } catch (fault) {
      env.onDisplayFault(fault);
      return "–";
    }
  }
}
