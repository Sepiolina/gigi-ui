/*
 * AUTO-GENERATED FILE — DO NOT EDIT DIRECTLY.
 * Generated from crates/gembarq-edit via `node scripts/codegen-ir.mjs` (RFC-001 D-25).
 */

/**
 * A semantic edit command from a visual pane (RFC-001 §8.3).
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "EditCommand".
 */
export type EditCommand =
  | {
      /**
       * Child index (clamped to the child count).
       */
      index: number;
      kind: "insert_widget";
      /**
       * Layout block, station, or widget.
       */
      parent: NodeRef;
      /**
       * The widget.
       */
      widget: WidgetSpec;
    }
  | {
      /**
       * Child index in the new container.
       */
      index: number;
      kind: "move_node";
      /**
       * New container.
       */
      newParent: NodeRef;
      /**
       * Node to move.
       */
      node: NodeRef;
    }
  | {
      kind: "delete_node";
      /**
       * Node to delete.
       */
      node: NodeRef;
    }
  | {
      /**
       * Expression source, or `null` to remove the prop.
       */
      exprSrc?: string | null;
      kind: "set_prop";
      /**
       * Widget, behavior or station.
       */
      node: NodeRef;
      /**
       * Prop name.
       */
      prop: string;
    }
  | {
      /**
       * The field.
       */
      field: StateFieldSpec;
      kind: "upsert_state_field";
      /**
       * `"global"` or `{ station }` for a `local` field.
       */
      scope: Scope;
    }
  | {
      /**
       * The behavior.
       */
      behavior: BehaviorSpec;
      kind: "upsert_behavior";
      /**
       * `"app"` or `{ station }`.
       */
      scope: Scope;
    }
  | {
      /**
       * The event.
       */
      event: EventSpec;
      /**
       * Event index (clamped).
       */
      index: number;
      kind: "insert_event";
      /**
       * `"app"` or `{ station }`.
       */
      scope: Scope;
    }
  | {
      /**
       * Event, sub-event branch, `else` branch, match arm or `for` statement.
       */
      block: NodeRef;
      /**
       * Statement index (clamped).
       */
      index: number;
      kind: "insert_stmt";
      /**
       * Statement source.
       */
      stmtSrc: string;
    }
  | {
      kind: "replace_stmt";
      /**
       * Statement to replace.
       */
      node: NodeRef;
      /**
       * New statement source.
       */
      stmtSrc: string;
    }
  | {
      /**
       * The event.
       */
      event: NodeRef;
      kind: "set_trigger";
      /**
       * Trigger source.
       */
      triggerSrc: string;
    }
  | {
      /**
       * Condition list (or pattern) source, or `null`.
       */
      condSrc?: string | null;
      kind: "set_condition";
      /**
       * Event, sub-event branch or match arm.
       */
      node: NodeRef;
    }
  | {
      /**
       * Conditions (sub-event) or pattern (match); `null` adds a plain `else`.
       */
      condSrc?: string | null;
      kind: "add_branch";
      /**
       * Sub-event or `match` statement.
       */
      node: NodeRef;
    }
  | {
      /**
       * The event.
       */
      event: NodeRef;
      kind: "set_policy";
      /**
       * New policy.
       */
      policy: PolicySpec;
    }
  | {
      kind: "rename_symbol";
      /**
       * New identifier.
       */
      newName: string;
      /**
       * What to rename.
       */
      symbol: SymbolRef;
    }
  | {
      /**
       * Diagnostic id from the snapshot.
       */
      diagnostic: string;
      /**
       * Index into the diagnostic's fix-its.
       */
      fixIndex: number;
      kind: "apply_fixit";
    };
/**
 * `"app"`/`"global"` keyword scope or a station scope.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "Scope".
 */
export type Scope =
  | ScopeKeyword
  | {
      /**
       * Station name.
       */
      station: string;
    };
/**
 * Keyword scope.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "ScopeKeyword".
 */
export type ScopeKeyword = "app" | "global";
/**
 * Concurrency policy keyword.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "PolicyKind".
 */
export type PolicyKind = "drop_if_busy" | "cancel_previous" | "queue";
/**
 * What to rename: the symbol at a text offset, or the symbol declared by a node.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "SymbolRef".
 */
export type SymbolRef =
  | {
      /**
       * Offset in the engine's encoding.
       */
      at: number;
    }
  | {
      /**
       * Declaring node.
       */
      node: NodeRef;
    };
/**
 * Result of `applyCommand`.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "CommandResult".
 */
export type CommandResult = Applied | Rejected;
/**
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "True".
 */
export type True = true;
/**
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "False".
 */
export type False = false;
/**
 * Why a command or text change was refused.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "RejectReason".
 */
export type RejectReason =
  "stale_version" | "invalid_target" | "would_not_parse" | "text_has_errors" | "unknown_document";
/**
 * A renameable program symbol, identified by its scope and name.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "Symbol".
 */
export type Symbol =
  | {
      kind: "station";
      /**
       * Station name.
       */
      name: string;
    }
  | {
      kind: "global";
      /**
       * Field name.
       */
      name: string;
    }
  | {
      kind: "config";
      /**
       * Field name.
       */
      name: string;
    }
  | {
      kind: "local";
      /**
       * Field name.
       */
      name: string;
      /**
       * Owning station.
       */
      station: string;
    }
  | {
      kind: "enum";
      /**
       * Enum name.
       */
      name: string;
    }
  | {
      /**
       * Enum name.
       */
      enum: string;
      kind: "variant";
      /**
       * Variant name.
       */
      name: string;
    }
  | {
      kind: "type";
      /**
       * Alias name.
       */
      name: string;
    }
  | {
      kind: "api";
      /**
       * Api name.
       */
      name: string;
    }
  | {
      /**
       * Api name.
       */
      api: string;
      kind: "endpoint";
      /**
       * Endpoint name.
       */
      name: string;
    }
  | {
      kind: "behavior";
      /**
       * Instance name.
       */
      name: string;
      /**
       * Owning station, or `None` for app scope.
       */
      station?: string | null;
    }
  | {
      kind: "widget";
      /**
       * Widget id.
       */
      name: string;
      /**
       * Owning station.
       */
      station: string;
    }
  | {
      kind: "label";
      /**
       * Label name.
       */
      name: string;
      /**
       * Owning station, or `None` for app scope.
       */
      station?: string | null;
    };
/**
 * Result of `applyText`.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "TextResult".
 */
export type TextResult = TextApplied | Rejected;

/**
 * Root type bundling the whole contract for JSON Schema generation.
 */
export interface EditContract {
  /**
   * Command.
   */
  command: EditCommand;
  /**
   * Command result.
   */
  commandResult: CommandResult;
  /**
   * Token legend.
   */
  legend: TokenLegend;
  /**
   * Symbol info.
   */
  symbolInfo: SymbolInfo;
  /**
   * Text edits.
   */
  textEdits: TextEdit[];
  /**
   * Text result.
   */
  textResult: TextResult;
}
/**
 * Reference to a node: a semantic path plus the snapshot version it was taken from.
 *
 * Paths without index segments (`station:S/layout/#banner`, `station:S/events/login`) are stable and accepted at any version; index paths are only valid for `version`.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "NodeRef".
 */
export interface NodeRef {
  /**
   * Semantic path (see `gembarq_edit::path`).
   */
  path: string;
  /**
   * Snapshot version the path was computed for.
   */
  version: number;
}
/**
 * A widget to insert.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "WidgetSpec".
 */
export interface WidgetSpec {
  /**
   * Child widgets (containers only).
   */
  children?: WidgetSpec[];
  /**
   * Optional `#id`.
   */
  id?: string | null;
  /**
   * Widget kind (`Button`, `Grid`, …).
   */
  kind: string;
  /**
   * Props in order.
   */
  props?: PropSpec[];
}
/**
 * `name: <expr>` pair used by widget props, behavior props and policy arguments.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "PropSpec".
 */
export interface PropSpec {
  /**
   * Expression source.
   */
  exprSrc: string;
  /**
   * Property name.
   */
  name: string;
}
/**
 * A `global`/`local` state field to create or replace (matched by name).
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "StateFieldSpec".
 */
export interface StateFieldSpec {
  /**
   * Initializer expression source.
   */
  initSrc: string;
  /**
   * Field name.
   */
  name: string;
  /**
   * Type source (`String?`, `List<WorkItem>`).
   */
  typeSrc: string;
  /**
   * `writable_by` list (`"@app"` or station names); `None` = no clause. Globals only.
   */
  writableBy?: string[] | null;
}
/**
 * A behavior instance to create or replace (matched by name).
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "BehaviorSpec".
 */
export interface BehaviorSpec {
  /**
   * Behavior kind (`Timer`, `KeyInput`, …).
   */
  kind: string;
  /**
   * Instance name.
   */
  name: string;
  /**
   * Props in order.
   */
  props?: PropSpec[];
}
/**
 * An event to insert.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "EventSpec".
 */
export interface EventSpec {
  /**
   * Body statements, one source string per statement.
   */
  body?: string[];
  /**
   * Optional `when` guard condition list source.
   */
  guardSrc?: string | null;
  /**
   * Optional `as` label.
   */
  label?: string | null;
  /**
   * Optional explicit policy.
   */
  policy?: PolicySpec | null;
  /**
   * Trigger source (`scanner.scan(code)`, `station.enter`, `change local.x`).
   */
  triggerSrc: string;
}
/**
 * Concurrency policy of an event.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "PolicySpec".
 */
export interface PolicySpec {
  /**
   * Arguments (`queue(max: 5)`); `name: ""` means positional.
   */
  args?: PropSpec[];
  /**
   * `drop_if_busy`, `cancel_previous` or `queue`.
   */
  kind: PolicyKind;
}
/**
 * An accepted command.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "Applied".
 */
export interface Applied {
  /**
   * Edits against the previous version's text (one transaction).
   */
  edits: TextEdit[];
  /**
   * Always `true`.
   */
  ok: True;
  /**
   * Node to select after the edit.
   */
  select?: NodeRef | null;
  /**
   * New snapshot.
   */
  snapshot: Snapshot;
  /**
   * Undo-stack label.
   */
  title: string;
}
/**
 * A single replacement of `from..to` with `insert`, in the engine's [`OffsetEncoding`].
 *
 * The shape matches CodeMirror 6's `ChangeSpec`, so Studio can dispatch edits unchanged. A list of edits always refers to the text *before* any of them is applied; ranges never overlap.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "TextEdit".
 */
export interface TextEdit {
  /**
   * Start offset (inclusive).
   */
  from: number;
  /**
   * Replacement text.
   */
  insert: string;
  /**
   * End offset (exclusive).
   */
  to: number;
}
/**
 * Editor state after open/applyText/applyCommand (RFC-001 §8.3).
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "Snapshot".
 */
export interface Snapshot {
  /**
   * Syntax and semantic diagnostics of the current text.
   */
  diagnostics: DiagnosticView[];
  /**
   * `true` if the text parses without errors.
   */
  parseOk: boolean;
  /**
   * Flat `[from, length, type, modifiers]` quadruples, sorted, in the engine's encoding. Type and modifier ids index `tokenTypes` / `tokenModifiers`.
   */
  semanticTokens: number[];
  /**
   * Document version (starts at 0, +1 per accepted change).
   */
  version: number;
  /**
   * View of the last text that parsed (`viewVersion` says which). Read-only while `parseOk` is false (RFC §8.4).
   */
  view: ViewModel;
  /**
   * Version the `view` was computed from.
   */
  viewVersion: number;
}
/**
 * A diagnostic in a snapshot (syntax errors use code `"syntax"`).
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "DiagnosticView".
 */
export interface DiagnosticView {
  /**
   * Diagnostic code (`E1001`) or `syntax`.
   */
  code: string;
  /**
   * Fix-it titles (apply with `apply_fixit`).
   */
  fixits?: string[];
  /**
   * Id for `apply_fixit` (`<code>@<from>-<to>#<n>`), unique within the snapshot.
   */
  id: string;
  /**
   * Message.
   */
  message: string;
  /**
   * Notes.
   */
  notes?: string[];
  /**
   * `error` or `warning`.
   */
  severity: string;
  /**
   * Primary span.
   */
  span: Span;
}
/**
 * Half-open `from..to` span in the engine's offset encoding.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "Span".
 */
export interface Span {
  /**
   * Start offset.
   */
  from: number;
  /**
   * End offset.
   */
  to: number;
}
/**
 * The whole file.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "ViewModel".
 */
export interface ViewModel {
  /**
   * Apis.
   */
  apis: ApiView[];
  /**
   * App header.
   */
  app?: AppView | null;
  /**
   * App-scoped behaviors.
   */
  behaviors: BehaviorView[];
  /**
   * `config` fields.
   */
  config: FieldView[];
  /**
   * Enums.
   */
  enums: EnumView[];
  /**
   * App-scoped events.
   */
  events: EventView[];
  /**
   * `global` fields.
   */
  globals: FieldView[];
  /**
   * Stations in file order.
   */
  stations: StationView[];
  /**
   * Type aliases.
   */
  types: NamedView[];
}
/**
 * Api with endpoints.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "ApiView".
 */
export interface ApiView {
  /**
   * Endpoints.
   */
  endpoints: NamedView[];
  /**
   * Name.
   */
  name: string;
  /**
   * Node reference.
   */
  node: NodeRef;
  /**
   * Span.
   */
  span: Span;
}
/**
 * A named declaration with only a source body.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "NamedView".
 */
export interface NamedView {
  /**
   * Name.
   */
  name: string;
  /**
   * Node reference.
   */
  node: NodeRef;
  /**
   * Span.
   */
  span: Span;
  /**
   * Full source.
   */
  src: string;
}
/**
 * `app "Name" version "x" start S`.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "AppView".
 */
export interface AppView {
  /**
   * App name source (quoted).
   */
  nameSrc: string;
  /**
   * Node reference.
   */
  node: NodeRef;
  /**
   * Span.
   */
  span: Span;
  /**
   * Start station.
   */
  start?: string | null;
  /**
   * Version source (quoted).
   */
  versionSrc: string;
}
/**
 * Behavior instance.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "BehaviorView".
 */
export interface BehaviorView {
  /**
   * Behavior kind.
   */
  kind: string;
  /**
   * Instance name.
   */
  name: string;
  /**
   * Node reference.
   */
  node: NodeRef;
  /**
   * Props.
   */
  props: PropView[];
  /**
   * Span.
   */
  span: Span;
}
/**
 * A `name: expr` prop.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "PropView".
 */
export interface PropView {
  /**
   * Expression source.
   */
  exprSrc: string;
  /**
   * Prop name (empty for positional policy arguments).
   */
  name: string;
  /**
   * Span of the whole `name: expr`.
   */
  span: Span;
}
/**
 * A `config`, `global` or `local` field.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "FieldView".
 */
export interface FieldView {
  /**
   * Initializer / default source.
   */
  initSrc?: string | null;
  /**
   * Name.
   */
  name: string;
  /**
   * Node reference.
   */
  node: NodeRef;
  /**
   * Span.
   */
  span: Span;
  /**
   * Type source.
   */
  typeSrc: string;
  /**
   * `writable_by` entries (`@app` or station names).
   */
  writableBy?: string[] | null;
}
/**
 * Enum with variants.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "EnumView".
 */
export interface EnumView {
  /**
   * Name.
   */
  name: string;
  /**
   * Node reference.
   */
  node: NodeRef;
  /**
   * Span.
   */
  span: Span;
  /**
   * Variant names.
   */
  variants: string[];
}
/**
 * Event row.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "EventView".
 */
export interface EventView {
  /**
   * Body rows.
   */
  body: StmtView[];
  /**
   * `when` guard source.
   */
  guardSrc?: string | null;
  /**
   * `as` label.
   */
  label?: string | null;
  /**
   * Node reference.
   */
  node: NodeRef;
  /**
   * Policy keyword (`drop_if_busy` when not written).
   */
  policy: string;
  /**
   * Policy arguments.
   */
  policyArgs: PropView[];
  /**
   * `true` if the policy is written in the source.
   */
  policyExplicit: boolean;
  /**
   * Span.
   */
  span: Span;
  /**
   * Trigger source (`scanner.scan(code)`).
   */
  triggerSrc: string;
}
/**
 * Statement row. Leaf actions carry `src`; compound rows carry `head` plus nested rows.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "StmtView".
 */
export interface StmtView {
  /**
   * Arms of a `match`.
   */
  arms?: BranchView[];
  /**
   * Body of a `for`.
   */
  body?: StmtView[];
  /**
   * `when` / `else when` / `else` branches of a sub-event.
   */
  branches?: BranchView[];
  /**
   * Header source of compound statements (`for x in xs`, `match expr`).
   */
  head?: string | null;
  /**
   * `sub_event`, `set`, `reset`, `let`, `goto`, `wait`, `stop`, `for`, `match`, `expr`.
   */
  kind: string;
  /**
   * Node reference.
   */
  node: NodeRef;
  /**
   * Span.
   */
  span: Span;
  /**
   * Full source of leaf statements.
   */
  src?: string | null;
}
/**
 * Branch of a sub-event (`when`/`else_when`/`else`) or a `match` arm (`arm`).
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "BranchView".
 */
export interface BranchView {
  /**
   * Rows.
   */
  body: StmtView[];
  /**
   * Conditions (`when`) or pattern (`arm`) source.
   */
  condSrc?: string | null;
  /**
   * `when`, `else_when`, `else` or `arm`.
   */
  kind: string;
  /**
   * Node reference (use as `insert_stmt.block`).
   */
  node: NodeRef;
  /**
   * Span.
   */
  span: Span;
}
/**
 * Station.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "StationView".
 */
export interface StationView {
  /**
   * Station behaviors.
   */
  behaviors: BehaviorView[];
  /**
   * Station events.
   */
  events: EventView[];
  /**
   * Layout block reference, if any.
   */
  layout?: NodeRef | null;
  /**
   * `local` fields.
   */
  locals: FieldView[];
  /**
   * Name.
   */
  name: string;
  /**
   * Node reference.
   */
  node: NodeRef;
  /**
   * Span.
   */
  span: Span;
  /**
   * `title = …` source.
   */
  titleSrc?: string | null;
  /**
   * Root widgets.
   */
  widgets: WidgetView[];
}
/**
 * Widget tree node.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "WidgetView".
 */
export interface WidgetView {
  /**
   * Children.
   */
  children: WidgetView[];
  /**
   * `#id`.
   */
  id?: string | null;
  /**
   * Widget kind.
   */
  kind: string;
  /**
   * Node reference.
   */
  node: NodeRef;
  /**
   * Props.
   */
  props: PropView[];
  /**
   * Span.
   */
  span: Span;
}
/**
 * A refused change.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "Rejected".
 */
export interface Rejected {
  /**
   * Explanation for the UI.
   */
  message: string;
  /**
   * Always `false`.
   */
  ok: False;
  /**
   * Reason code.
   */
  reason: RejectReason;
}
/**
 * Token legend for [`Snapshot::semantic_tokens`].
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "TokenLegend".
 */
export interface TokenLegend {
  /**
   * Modifier names by bit.
   */
  tokenModifiers: string[];
  /**
   * Token type names by id.
   */
  tokenTypes: string[];
}
/**
 * Symbol information for the occurrence at an offset (hover/rename preview).
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "SymbolInfo".
 */
export interface SymbolInfo {
  /**
   * Every occurrence (declaration first if present).
   */
  occurrences: Span[];
  /**
   * The symbol.
   */
  symbol: Symbol;
}
/**
 * An accepted text change.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "TextApplied".
 */
export interface TextApplied {
  /**
   * Always `true`.
   */
  ok: True;
  /**
   * New snapshot.
   */
  snapshot: Snapshot;
}
