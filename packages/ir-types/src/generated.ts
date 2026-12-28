/*
 * AUTO-GENERATED FILE — DO NOT EDIT DIRECTLY.
 * Generated from crates/gembarq-ir via `node scripts/codegen-ir.mjs` (RFC-001 D-25).
 */

/**
 * Authentication mechanism for an [`IrApi`].
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrAuth".
 */
export type IrAuth =
  | {
      kind: "none";
    }
  | {
      kind: "profile";
      /**
       * Profile name in `instancer.toml` `[profiles.<name>]`.
       */
      name: string;
    }
  | {
      /**
       * Expression yielding a bearer token string.
       */
      expr: IrExpr;
      kind: "bearer";
    };
/**
 * Pure or awaitable expression node (RFC-001 §7.1).
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrExpr".
 */
export type IrExpr =
  | {
      op: "null";
    }
  | {
      op: "bool";
      /**
       * Literal boolean value.
       */
      value: boolean;
    }
  | {
      op: "int";
      /**
       * Literal integer value.
       */
      value: number;
    }
  | {
      op: "float";
      /**
       * Literal float value.
       */
      value: number;
    }
  | {
      op: "string";
      /**
       * Literal string value.
       */
      value: string;
    }
  | {
      /**
       * Milliseconds.
       */
      ms: number;
      op: "duration_ms";
    }
  | {
      /**
       * Config key name.
       */
      key: string;
      op: "config";
      /**
       * Zero-based config slot.
       */
      slot: number;
    }
  | {
      op: "global";
      /**
       * Global slot index.
       */
      slot: number;
    }
  | {
      op: "local";
      /**
       * Station-local slot index.
       */
      slot: number;
    }
  | {
      /**
       * Binding name.
       */
      name: string;
      op: "binder";
    }
  | {
      op: "row";
    }
  | {
      /**
       * Receiver expression.
       */
      base: IrExpr;
      /**
       * Field name.
       */
      field: string;
      op: "field";
    }
  | {
      /**
       * Collection expression.
       */
      base: IrExpr;
      /**
       * Index expression.
       */
      index: IrExpr;
      op: "index";
    }
  | {
      /**
       * Enum ID in `enums`.
       */
      enum_id: number;
      op: "variant";
      /**
       * Zero-based variant index in `enums[enum_id].variants`.
       */
      variant: number;
    }
  | {
      /**
       * Built-in enum name.
       */
      enum_name: string;
      op: "builtin_variant";
      /**
       * Variant name.
       */
      variant: string;
    }
  | {
      /**
       * Constructor payload arguments.
       */
      args: IrExpr[];
      /**
       * Constructor name.
       */
      ctor: string;
      op: "construct";
    }
  | {
      /**
       * Positional argument expressions.
       */
      args: IrExpr[];
      /**
       * Function name.
       */
      name: string;
      op: "call_builtin";
    }
  | {
      /**
       * Behavior ID within `scope`.
       */
      behavior: number;
      op: "behavior_expr";
      /**
       * Property name.
       */
      prop: string;
      /**
       * Behavior owning scope.
       */
      scope: IrBehaviorScope;
    }
  | {
      op: "widget_expr";
      /**
       * Property name.
       */
      prop: string;
      /**
       * Station-local widget ID.
       */
      widget: number;
    }
  | {
      op: "widget_ref";
      /**
       * Station-local widget ID.
       */
      widget: number;
    }
  | {
      /**
       * Behavior ID within `scope`.
       */
      behavior: number;
      op: "behavior_ref";
      /**
       * Behavior owning scope.
       */
      scope: IrBehaviorScope;
    }
  | {
      /**
       * API ID.
       */
      api: number;
      /**
       * Endpoint ID within `api`.
       */
      endpoint: number;
      op: "sse_endpoint";
    }
  | {
      /**
       * Handler ID within `scope`.
       */
      handler: number;
      op: "label_busy";
      /**
       * Scope owning the handler.
       */
      scope: IrScopeRef;
    }
  | {
      /**
       * Field/entry map (sorted keys for canonical JCS).
       */
      fields: {
        [k: string]: IrExpr;
      };
      op: "record";
    }
  | {
      /**
       * Ordered element expressions.
       */
      items: IrExpr[];
      op: "list";
    }
  | {
      /**
       * Operand expression.
       */
      expr: IrExpr;
      op: "un_op";
      /**
       * Operator token.
       */
      operator: string;
    }
  | {
      /**
       * Left operand.
       */
      lhs: IrExpr;
      /**
       * Numeric semantics for arithmetic operators (`+ - * / %`), taken from the checked result type. `null` for non-numeric operators. JS runtimes cannot tell `Float` `2.0` from `Int` `2`, so they must use this tag instead of inspecting values.
       */
      numeric?: IrNumericKind | null;
      op: "bin_op";
      /**
       * Operator token.
       */
      operator: string;
      /**
       * Right operand.
       */
      rhs: IrExpr;
    }
  | {
      /**
       * Optional left operand.
       */
      lhs: IrExpr;
      op: "coalesce";
      /**
       * Fallback right operand.
       */
      rhs: IrExpr;
    }
  | {
      /**
       * Boolean condition.
       */
      cond: IrExpr;
      /**
       * Else-branch expression.
       */
      else_expr: IrExpr;
      op: "if";
      /**
       * Then-branch expression.
       */
      then_expr: IrExpr;
    }
  | {
      /**
       * Ordered arms.
       */
      arms: IrMatchExprArm[];
      op: "match";
      /**
       * Scrutinee expression.
       */
      scrutinee: IrExpr;
    }
  | {
      /**
       * Finds the translations of the text (A-68). Only given when it has one.
       */
      key?: string | null;
      op: "interp";
      /**
       * Ordered literal and expression parts.
       */
      parts: IrInterpPart[];
    }
  | {
      /**
       * API ID.
       */
      api: number;
      /**
       * Positional argument expressions.
       */
      args: IrExpr[];
      /**
       * Endpoint ID within `api`.
       */
      endpoint: number;
      op: "await_endpoint";
    }
  | {
      /**
       * Action name.
       */
      action: string;
      /**
       * Positional argument expressions.
       */
      args: IrExpr[];
      op: "await_singleton";
      /**
       * Singleton name (`alert`).
       */
      singleton: string;
    }
  | {
      /**
       * Action name.
       */
      action: string;
      /**
       * Positional argument expressions.
       */
      args: IrExpr[];
      /**
       * Behavior ID within `scope`.
       */
      behavior: number;
      op: "await_behavior";
      /**
       * Behavior owning scope.
       */
      scope: IrBehaviorScope;
    };
/**
 * Behavior scope qualifier (`app` vs `station`).
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrBehaviorScope".
 */
export type IrBehaviorScope = "app" | "station";
/**
 * Scope reference used for `writable_by` and label-busy lookups.
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrScopeRef".
 */
export type IrScopeRef =
  | {
      scope: "app";
    }
  | {
      scope: "station";
      /**
       * Owning station ID.
       */
      station: number;
    };
/**
 * Numeric semantics of an arithmetic [`IrExpr::BinOp`].
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrNumericKind".
 */
export type IrNumericKind = "int" | "float";
/**
 * Match / `is` pattern node.
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrPattern".
 */
export type IrPattern =
  | {
      pat: "wildcard";
    }
  | {
      /**
       * Bound variable name.
       */
      name: string;
      pat: "bind";
    }
  | {
      pat: "null";
    }
  | {
      pat: "bool";
      /**
       * Expected boolean.
       */
      value: boolean;
    }
  | {
      pat: "int";
      /**
       * Expected integer.
       */
      value: number;
    }
  | {
      pat: "float";
      /**
       * Expected float.
       */
      value: number;
    }
  | {
      pat: "string";
      /**
       * Expected string.
       */
      value: string;
    }
  | {
      /**
       * Upper bound.
       */
      end: number;
      /**
       * `true` for `..=`, `false` for `..`.
       */
      inclusive: boolean;
      pat: "range";
      /**
       * Inclusive lower bound.
       */
      start: number;
    }
  | {
      pat: "or";
      /**
       * Alternative patterns.
       */
      patterns: IrPattern[];
    }
  | {
      /**
       * Enum ID in `enums`.
       */
      enum_id: number;
      pat: "variant";
      /**
       * Variant index in `enums[enum_id].variants`.
       */
      variant: number;
    }
  | {
      /**
       * Built-in enum name.
       */
      enum_name: string;
      pat: "builtin_variant";
      /**
       * Variant name.
       */
      variant: string;
    }
  | {
      /**
       * Sub-patterns for payload fields.
       */
      args: IrPattern[];
      /**
       * Constructor name.
       */
      ctor: string;
      pat: "construct";
    };
/**
 * Segment inside an interpolated string expression ([`IrExpr::Interp`]).
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrInterpPart".
 */
export type IrInterpPart =
  | {
      part: "lit";
      /**
       * Literal text.
       */
      text: string;
    }
  | {
      /**
       * Expression to evaluate and stringify.
       */
      expr: IrExpr;
      part: "expr";
    };
/**
 * Static base URL source for an [`IrApi`].
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrBaseUrl".
 */
export type IrBaseUrl =
  | {
      kind: "literal";
      /**
       * URL string.
       */
      value: string;
    }
  | {
      /**
       * Config key name.
       */
      key: string;
      kind: "config";
      /**
       * Config slot index.
       */
      slot: number;
    };
/**
 * Wire placement of an [`IrEndpointParam`].
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrParamKind".
 */
export type IrParamKind = "path" | "query" | "header" | "body" | "part";
/**
 * Canonical IR type representation used by the runtime decoder and Studio.
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrTy".
 */
export type IrTy =
  | {
      k: "unit";
    }
  | {
      k: "bool";
    }
  | {
      k: "int";
    }
  | {
      k: "float";
    }
  | {
      k: "string";
    }
  | {
      k: "duration";
    }
  | {
      k: "timestamp";
    }
  | {
      k: "bytes";
    }
  | {
      k: "file";
    }
  | {
      k: "json";
    }
  | {
      k: "opt";
      /**
       * Inner non-optional type.
       */
      of: IrTy;
    }
  | {
      k: "list";
      /**
       * Element type.
       */
      of: IrTy;
    }
  | {
      k: "map";
      /**
       * Key type.
       */
      key: IrTy;
      /**
       * Value type.
       */
      value: IrTy;
    }
  | {
      /**
       * Error payload type.
       */
      err: IrTy;
      k: "result";
      /**
       * Success payload type.
       */
      ok: IrTy;
    }
  | {
      /**
       * Enum ID.
       */
      id: number;
      k: "enum";
    }
  | {
      k: "builtin_enum";
      /**
       * Built-in enum name.
       */
      name: string;
    }
  | {
      /**
       * Type declaration ID.
       */
      id: number;
      k: "type_ref";
    }
  | {
      /**
       * Ordered record fields.
       */
      fields: IrRecordField[];
      k: "record";
    };
/**
 * Segment of an endpoint URL path template.
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrPathSegment".
 */
export type IrPathSegment =
  | {
      seg: "lit";
      /**
       * Literal text.
       */
      text: string;
    }
  | {
      /**
       * Parameter name to URL-encode and substitute.
       */
      name: string;
      seg: "param";
    };
/**
 * Assignable state place (`global.x.y` or `local.z`).
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrPlace".
 */
export type IrPlace =
  | {
      /**
       * Optional nested field names.
       */
      fields: string[];
      scope: "global";
      /**
       * Global slot index.
       */
      slot: number;
    }
  | {
      /**
       * Optional nested field names.
       */
      fields: string[];
      scope: "local";
      /**
       * Station-local slot index.
       */
      slot: number;
    };
/**
 * Executable statement/action in an event handler body (RFC-001 §7.1, §9.5).
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrAction".
 */
export type IrAction =
  | {
      act: "set";
      /**
       * Assignment operator (`"="`, `"+="`, `"-="`).
       */
      op: string;
      /**
       * Target state place.
       */
      place: IrPlace;
      /**
       * Source byte span.
       *
       * @minItems 2
       * @maxItems 2
       */
      src: [number, number];
      /**
       * Right-hand expression.
       */
      value: IrExpr;
    }
  | {
      act: "reset";
      /**
       * Target state place.
       */
      place: IrPlace;
      /**
       * Source byte span.
       *
       * @minItems 2
       * @maxItems 2
       */
      src: [number, number];
    }
  | {
      act: "let";
      /**
       * Binding name.
       */
      name: string;
      /**
       * Source byte span.
       *
       * @minItems 2
       * @maxItems 2
       */
      src: [number, number];
      /**
       * Initializer expression.
       */
      value: IrExpr;
    }
  | {
      act: "call_behavior";
      /**
       * Action name.
       */
      action: string;
      /**
       * Evaluated positional arguments.
       */
      args: IrExpr[];
      /**
       * Behavior ID within `scope`.
       */
      behavior: number;
      /**
       * Behavior owning scope (`app` or `station`).
       */
      scope: IrBehaviorScope;
      /**
       * Source byte span.
       *
       * @minItems 2
       * @maxItems 2
       */
      src: [number, number];
    }
  | {
      act: "call_singleton";
      /**
       * Action name (`play`, `info`, `warn`, `error`, `success`).
       */
      action: string;
      /**
       * Evaluated positional arguments.
       */
      args: IrExpr[];
      /**
       * Singleton name (`audio`, `toast`).
       */
      singleton: string;
      /**
       * Source byte span.
       *
       * @minItems 2
       * @maxItems 2
       */
      src: [number, number];
    }
  | {
      act: "call_widget";
      /**
       * Action name.
       */
      action: string;
      /**
       * Evaluated positional arguments.
       */
      args: IrExpr[];
      /**
       * Source byte span.
       *
       * @minItems 2
       * @maxItems 2
       */
      src: [number, number];
      /**
       * Station-local widget ID.
       */
      widget: number;
    }
  | {
      act: "await_endpoint";
      /**
       * API ID.
       */
      api: number;
      /**
       * Positional argument expressions.
       */
      args: IrExpr[];
      /**
       * Endpoint ID within `api`.
       */
      endpoint: number;
      /**
       * Source byte span.
       *
       * @minItems 2
       * @maxItems 2
       */
      src: [number, number];
    }
  | {
      act: "await_singleton";
      /**
       * Action name.
       */
      action: string;
      /**
       * Positional argument expressions.
       */
      args: IrExpr[];
      /**
       * Singleton name (`alert`).
       */
      singleton: string;
      /**
       * Source byte span.
       *
       * @minItems 2
       * @maxItems 2
       */
      src: [number, number];
    }
  | {
      act: "await_behavior";
      /**
       * Action name.
       */
      action: string;
      /**
       * Positional argument expressions.
       */
      args: IrExpr[];
      /**
       * Behavior ID within `scope`.
       */
      behavior: number;
      /**
       * Behavior owning scope (`app` or `station`).
       */
      scope: IrBehaviorScope;
      /**
       * Source byte span.
       *
       * @minItems 2
       * @maxItems 2
       */
      src: [number, number];
    }
  | {
      act: "when";
      /**
       * Ordered branches.
       */
      branches: IrWhenBranch[];
      /**
       * Source byte span.
       *
       * @minItems 2
       * @maxItems 2
       */
      src: [number, number];
    }
  | {
      act: "match";
      /**
       * Ordered arms.
       */
      arms: IrMatchActionArm[];
      /**
       * Scrutinee expression (commonly an `await_endpoint` or `await_behavior`).
       */
      scrutinee: IrExpr;
      /**
       * Source byte span.
       *
       * @minItems 2
       * @maxItems 2
       */
      src: [number, number];
    }
  | {
      act: "for";
      /**
       * Loop variable name.
       */
      binder: string;
      /**
       * Body actions.
       */
      body: IrAction[];
      /**
       * List expression snapshotted before iteration.
       */
      iterable: IrExpr;
      /**
       * Source byte span.
       *
       * @minItems 2
       * @maxItems 2
       */
      src: [number, number];
    }
  | {
      act: "wait";
      /**
       * Duration expression (milliseconds).
       */
      duration: IrExpr;
      /**
       * Source byte span.
       *
       * @minItems 2
       * @maxItems 2
       */
      src: [number, number];
    }
  | {
      act: "goto";
      /**
       * Source byte span.
       *
       * @minItems 2
       * @maxItems 2
       */
      src: [number, number];
      /**
       * Target station ID.
       */
      station: number;
    }
  | {
      act: "stop";
      /**
       * Source byte span.
       *
       * @minItems 2
       * @maxItems 2
       */
      src: [number, number];
    }
  | {
      act: "expr";
      /**
       * Expression.
       */
      expr: IrExpr;
      /**
       * Source byte span.
       *
       * @minItems 2
       * @maxItems 2
       */
      src: [number, number];
    };
/**
 * Per-handler concurrency policy (RFC-001 §9.4).
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrPolicy".
 */
export type IrPolicy =
  | {
      /**
       * Optional feedback cue expression (e.g. `Cue.Warn`).
       */
      feedback?: IrExpr | null;
      kind: "drop_if_busy";
    }
  | {
      kind: "cancel_previous";
    }
  | {
      kind: "queue";
      /**
       * Maximum queued triggers (default `16`).
       */
      max: number;
      /**
       * Overflow strategy (`"drop_newest"` or `"drop_oldest"`).
       */
      overflow: string;
    };
/**
 * Resolved event trigger source.
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrTrigger".
 */
export type IrTrigger =
  | {
      /**
       * Event name (`start` or `error`).
       */
      event: string;
      kind: "app_lifecycle";
    }
  | {
      /**
       * Event name (`enter` or `exit`).
       */
      event: string;
      kind: "station_lifecycle";
    }
  | {
      kind: "change";
      /**
       * Observed state place.
       */
      place: IrPlace;
    }
  | {
      /**
       * Index into `app_scope.behaviors`.
       */
      behavior: number;
      /**
       * Event name (e.g. `hotkey`).
       */
      event: string;
      kind: "app_behavior";
    }
  | {
      /**
       * Index into the current station's `behaviors`.
       */
      behavior: number;
      /**
       * Event name (e.g. `scan`, `tick`, `message`).
       */
      event: string;
      kind: "station_behavior";
    }
  | {
      /**
       * Event name (e.g. `click`, `dropped`, `row_selected`).
       */
      event: string;
      kind: "widget";
      /**
       * Station-local widget ID.
       */
      widget: number;
    };
/**
 * Piece of a translated text with values.
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrTextPart".
 */
export type IrTextPart =
  | {
      part: "lit";
      /**
       * The text.
       */
      text: string;
    }
  | {
      /**
       * Which one, from 0 in the order of the text.
       */
      index: number;
      part: "value";
    };

/**
 * Complete compiled IR for a single `.gembarq` application (`ir_version: 1`).
 */
export interface IrApp {
  /**
   * Declared HTTP/SSE `api` blocks (indexed by `id`).
   */
  apis: IrApi[];
  /**
   * Application header metadata (`app "..." version "..." start ...`).
   */
  app: IrAppMeta;
  /**
   * Application-scoped behaviors and event handlers (live for the full session).
   */
  app_scope: IrAppScope;
  /**
   * Declared `config` fields.
   */
  config: IrConfigField[];
  /**
   * Declared user `enum` definitions (indexed by `id`).
   */
  enums: IrEnumDecl[];
  /**
   * Declared cross-station `global` state slots (indexed by `slot`).
   */
  globals: IrGlobalSlot[];
  /**
   * Schema format version (currently `1`).
   */
  ir_version: number;
  /**
   * Translations of the texts the app shows (`language th { … }`, A-68). Left out of the JSON when there are none, so apps without them keep their digests.
   */
  languages?: IrLanguage[];
  /**
   * Required behaviors and host capabilities inferred from the application.
   */
  requires: IrRequires;
  /**
   * Source-map metadata linking spans back to the originating file.
   */
  source_map: IrSourceMap;
  /**
   * Station views (indexed by `id`).
   */
  stations: IrStation[];
  /**
   * Declared user `type` aliases (indexed by `id`).
   */
  types: IrTypeDecl[];
}
/**
 * HTTP/SSE API block (`api Mes { ... }`).
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrApi".
 */
export interface IrApi {
  /**
   * Authentication strategy.
   */
  auth: IrAuth;
  /**
   * Statically analyzable base URL.
   */
  base_url: IrBaseUrl;
  /**
   * Endpoints declared in this API (indexed by local `id`).
   */
  endpoints: IrEndpoint[];
  /**
   * Dynamic headers evaluated on each request.
   */
  headers: {
    [k: string]: IrExpr;
  };
  /**
   * Zero-based API ID.
   */
  id: number;
  /**
   * Optional JSON wire key casing convention (`"camel"`, `"snake"`, `"pascal"`).
   */
  json_case?: string | null;
  /**
   * Optional maximum response payload size in bytes.
   */
  max_response_bytes?: number | null;
  /**
   * API name.
   */
  name: string;
  /**
   * Optional default retry policy (applied to idempotent endpoints only).
   */
  retry?: IrRetry | null;
  /**
   * Default request timeout in milliseconds.
   */
  timeout_ms: number;
}
/**
 * Single arm in an expression-level [`IrExpr::Match`].
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrMatchExprArm".
 */
export interface IrMatchExprArm {
  /**
   * Arm pattern.
   */
  pat: IrPattern;
  /**
   * Arm result expression.
   */
  value: IrExpr;
}
/**
 * Single HTTP or SSE endpoint inside an [`IrApi`].
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrEndpoint".
 */
export interface IrEndpoint {
  /**
   * Optional request body encoding (`"json"`, `"multipart"`, `"form"`).
   */
  body_mode?: string | null;
  /**
   * Zero-based endpoint ID within its owning [`IrApi`].
   */
  id: number;
  /**
   * Whether retrying or cancelling this endpoint is idempotent.
   */
  idempotent: boolean;
  /**
   * HTTP method (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `SSE`).
   */
  method: string;
  /**
   * Endpoint name.
   */
  name: string;
  /**
   * What the answer says when all went well (A-82); any other text is an error.
   */
  ok_when?: IrOkWhen | null;
  /**
   * Leaves out empty (`none`) fields of what is sent instead of sending `null` (A-64).
   */
  omit_none?: boolean;
  /**
   * Ordered parameters matching call-site argument order.
   */
  params: IrEndpointParam[];
  /**
   * Parsed path template segments.
   */
  path: IrPathSegment[];
  /**
   * Decoded response payload type (`T` in `Result<T, HttpError>`, or SSE item type).
   */
  response: IrTy;
  /**
   * Optional per-endpoint retry override.
   */
  retry?: IrRetry | null;
  /**
   * Optional per-endpoint timeout override in milliseconds.
   */
  timeout_ms?: number | null;
}
/**
 * The text of an answer that tells whether the server did what was asked (A-82).
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrOkWhen".
 */
export interface IrOkWhen {
  /**
   * Field of the answer, as the app names it.
   */
  field: string;
  /**
   * What it says when all went well.
   */
  text: string;
}
/**
 * Single parameter of an [`IrEndpoint`].
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrEndpointParam".
 */
export interface IrEndpointParam {
  /**
   * Resolved wire placement (`path`, `query`, `header`, `body`, `part`).
   */
  kind: IrParamKind;
  /**
   * Parameter name.
   */
  name: string;
  /**
   * Parameter type.
   */
  ty: IrTy;
  /**
   * The server's own name (`as "If-Match"`, A-64); absent = `name`.
   */
  wire?: string | null;
}
/**
 * Field inside an [`IrTy::Record`].
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrRecordField".
 */
export interface IrRecordField {
  /**
   * DSL field name.
   */
  name: string;
  /**
   * Field type.
   */
  ty: IrTy;
  /**
   * Wire JSON field name (explicit `as "..."` override, or identical to `name`).
   */
  wire: string;
}
/**
 * Retry configuration for idempotent HTTP requests.
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrRetry".
 */
export interface IrRetry {
  /**
   * Initial exponential backoff delay in milliseconds.
   */
  backoff_ms: number;
  /**
   * Maximum retry attempts after the initial request.
   */
  max: number;
}
/**
 * Application header metadata.
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrAppMeta".
 */
export interface IrAppMeta {
  /**
   * Main colour of the app, `#rrggbb`, in place of the theme's (`color = "…"`, A-70).
   */
  color?: string | null;
  /**
   * How round corners are, in place of the theme's (`corners = "…"`, A-70).
   */
  corners?: string | null;
  /**
   * DSL language version (`lang = 1`).
   */
  lang: number;
  /**
   * Language the app is written in (`language = "th"`, A-68); English when it is not given.
   */
  language?: string | null;
  /**
   * Human-readable application name.
   */
  name: string;
  /**
   * Station ID entered automatically after `app.start`.
   */
  start_station: number;
  /**
   * Name of the app's look (`midnight`, `paper`, …), a built-in theme from `themes.json`.
   */
  theme?: string | null;
  /**
   * Application semantic version string.
   */
  version: string;
  /**
   * How the app's window opens (`window = "fullscreen"`, A-80); the settings of a PC count more.
   */
  window?: string | null;
}
/**
 * Application-scoped behaviors and event handlers.
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrAppScope".
 */
export interface IrAppScope {
  /**
   * App-scoped behavior instances (live across all stations).
   */
  behaviors: IrBehavior[];
  /**
   * App-scoped event handlers.
   */
  handlers: IrHandler[];
}
/**
 * Behavior instance declaration (`Timer refresh { ... }`).
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrBehavior".
 */
export interface IrBehavior {
  /**
   * State places the behavior writes (`RecordStore { rows: local.records }`, A-44). Left out of the JSON when empty, so apps without one keep their digests.
   */
  binds?: {
    [k: string]: IrPlace;
  };
  /**
   * Zero-based ID within its owning scope (`app_scope` or `station`).
   */
  id: number;
  /**
   * Behavior kind (`Timer`, `KeyInput`, `FilePicker`, `HttpStream`, …).
   */
  kind: string;
  /**
   * Instance name.
   */
  name: string;
  /**
   * Evaluated configuration properties.
   */
  props: {
    [k: string]: IrExpr;
  };
  /**
   * Original source byte span.
   *
   * @minItems 2
   * @maxItems 2
   */
  src: [number, number];
}
/**
 * Compiled event handler (`on <trigger> [as label] [policy] [when guard] { body }`).
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrHandler".
 */
export interface IrHandler {
  /**
   * Ordered trigger binder names.
   */
  binders: string[];
  /**
   * Sequential action statements.
   */
  body: IrAction[];
  /**
   * Dispatch-time guard conditions (`when ...`).
   */
  guard: IrCondition[];
  /**
   * Zero-based handler ID within its owning scope (`app_scope` or `station`).
   */
  id: number;
  /**
   * Optional `as <label>` name.
   */
  label?: string | null;
  /**
   * Concurrency policy.
   */
  policy: IrPolicy;
  /**
   * Original source byte span.
   *
   * @minItems 2
   * @maxItems 2
   */
  src: [number, number];
  /**
   * Trigger source.
   */
  trigger: IrTrigger;
}
/**
 * Single `when` / `else when` / `else` branch in an [`IrAction::When`].
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrWhenBranch".
 */
export interface IrWhenBranch {
  /**
   * Branch body actions.
   */
  body: IrAction[];
  /**
   * `Some(conds)` for `when` / `else when`, `None` for `else`.
   */
  conditions?: IrCondition[] | null;
}
/**
 * Condition in an event guard or `when` branch (`expr` or `expr is pattern`).
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrCondition".
 */
export interface IrCondition {
  /**
   * Scrutinee or boolean expression.
   */
  expr: IrExpr;
  /**
   * Optional pattern (`null` means boolean condition).
   */
  pattern?: IrPattern | null;
}
/**
 * Single arm in a statement-level [`IrAction::Match`].
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrMatchActionArm".
 */
export interface IrMatchActionArm {
  /**
   * Arm body actions.
   */
  body: IrAction[];
  /**
   * Arm pattern.
   */
  pat: IrPattern;
}
/**
 * Declared `config` field.
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrConfigField".
 */
export interface IrConfigField {
  /**
   * Optional default literal expression (`null` means required at boot).
   */
  default?: IrExpr | null;
  /**
   * Key name looked up in `instancer.toml` `[config]`.
   */
  key: string;
  /**
   * Zero-based slot index.
   */
  slot: number;
  /**
   * Resolved field type.
   */
  ty: IrTy;
}
/**
 * Declared user `enum`.
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrEnumDecl".
 */
export interface IrEnumDecl {
  /**
   * Zero-based enum ID.
   */
  id: number;
  /**
   * Enum name.
   */
  name: string;
  /**
   * Ordered variants (indexed by discriminant `0..N`).
   */
  variants: IrEnumVariant[];
}
/**
 * Single variant inside an [`IrEnumDecl`].
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrEnumVariant".
 */
export interface IrEnumVariant {
  /**
   * DSL variant name (`Passed`).
   */
  name: string;
  /**
   * JSON wire representation (`"PASSED"`, or identical to `name` if not overridden).
   */
  wire: string;
}
/**
 * Cross-station `global` state slot.
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrGlobalSlot".
 */
export interface IrGlobalSlot {
  /**
   * Pure constant initializer expression.
   */
  init: IrExpr;
  /**
   * Global field name.
   */
  name: string;
  /**
   * Zero-based slot index.
   */
  slot: number;
  /**
   * Resolved slot type.
   */
  ty: IrTy;
  /**
   * Optional compile-time write guard (`null` = writable from any scope).
   */
  writable_by?: IrScopeRef[] | null;
}
/**
 * Translations into one language (A-68).
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrLanguage".
 */
export interface IrLanguage {
  /**
   * Language code (`th`, `pt-BR`).
   */
  code: string;
  /**
   * Texts with values, by [`IrExpr::Interp`]'s `key`.
   */
  templates: {
    [k: string]: IrTextPart[];
  };
  /**
   * Texts without values, by the text as the app shows it.
   */
  texts: {
    [k: string]: string;
  };
}
/**
 * Runtime and host capability requirements inferred during compilation.
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrRequires".
 */
export interface IrRequires {
  /**
   * Required behavior contracts in `<Kind>@<version>` form (sorted, unique).
   */
  behaviors: string[];
  /**
   * Required host capabilities (e.g. `http`, `dialog`, `watch`, `audio`, sorted, unique).
   */
  host_capabilities: string[];
}
/**
 * Source-map metadata for diagnostics, trace replay, and Studio round-trip.
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrSourceMap".
 */
export interface IrSourceMap {
  /**
   * Normalized forward-slash source filename (no OS-specific drive/absolute prefix).
   */
  file: string;
}
/**
 * Compiled station definition.
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrStation".
 */
export interface IrStation {
  /**
   * Station-scoped behavior instances.
   */
  behaviors: IrBehavior[];
  /**
   * Station-scoped event handlers.
   */
  handlers: IrHandler[];
  /**
   * Zero-based station ID.
   */
  id: number;
  /**
   * Root layout widget tree.
   */
  layout: IrWidget[];
  /**
   * Station-private `local` state slots (destroyed on every `station.exit`).
   */
  locals: IrLocalSlot[];
  /**
   * Station name.
   */
  name: string;
  /**
   * Optional dynamic station title expression.
   */
  title?: IrExpr | null;
}
/**
 * Layout widget node.
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrWidget".
 */
export interface IrWidget {
  /**
   * Two-way state bindings (e.g. `bind: local.badge`).
   */
  binds: {
    [k: string]: IrPlace;
  };
  /**
   * Ordered child widgets.
   */
  children: IrWidget[];
  /**
   * Zero-based station-local widget ID.
   */
  id: number;
  /**
   * Widget kind (`Grid`, `Button`, `DataTable`, …).
   */
  kind: string;
  /**
   * Optional `#id` name.
   */
  name?: string | null;
  /**
   * One-way reactive property expressions.
   */
  props: {
    [k: string]: IrExpr;
  };
  /**
   * Original source byte span.
   *
   * @minItems 2
   * @maxItems 2
   */
  src: [number, number];
}
/**
 * Station-private `local` state slot.
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrLocalSlot".
 */
export interface IrLocalSlot {
  /**
   * Initializer expression evaluated on every `station.enter`.
   */
  init: IrExpr;
  /**
   * Local field name.
   */
  name: string;
  /**
   * Zero-based station-local slot index (matches declaration order).
   */
  slot: number;
  /**
   * Resolved slot type.
   */
  ty: IrTy;
}
/**
 * Declared user `type` alias.
 *
 * This interface was referenced by `IrApp`'s JSON-Schema
 * via the `definition` "IrTypeDecl".
 */
export interface IrTypeDecl {
  /**
   * Zero-based type ID.
   */
  id: number;
  /**
   * Alias name.
   */
  name: string;
  /**
   * Underlying resolved type.
   */
  ty: IrTy;
}
