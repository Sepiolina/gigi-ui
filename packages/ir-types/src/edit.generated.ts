/*
 * AUTO-GENERATED FILE — DO NOT EDIT DIRECTLY.
 * Generated from crates/gembarq-edit via `node scripts/codegen-ir.mjs` (RFC-001 D-25).
 */

/**
 * What a step does or checks. The key it has in the file is its name here.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "TestStepKind".
 */
export type TestStepKind =
  | "press"
  | "type"
  | "enter"
  | "choose"
  | "turn_on"
  | "turn_off"
  | "open_tab"
  | "pick_row"
  | "pick_file"
  | "open_file"
  | "drop_files"
  | "scan"
  | "key"
  | "unlock"
  | "wait"
  | "scenario"
  | "answer"
  | "next_file"
  | "next_save"
  | "message"
  | "new_file"
  | "folder_away"
  | "folder_back"
  | "screen"
  | "see"
  | "not_see"
  | "value"
  | "can_press"
  | "cannot_press"
  | "sent"
  | "not_sent";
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
       * The api and the settings to write or remove.
       */
      api: ApiSpec;
      /**
       * A config value to declare or replace in the same step; an empty `initSrc` = no default.
       */
      config?: StateFieldSpec | null;
      kind: "upsert_api";
    }
  | {
      /**
       * The api.
       */
      api: NodeRef;
      /**
       * Settings of the api to write or remove with it (how its server spells names).
       */
      apiSettings?: SettingSpec[];
      /**
       * New `type` and `enum` declarations, one source string each.
       */
      decls?: string[];
      /**
       * The request.
       */
      endpoint: EndpointSpec;
      kind: "upsert_endpoint";
    }
  | {
      kind: "set_translations";
      /**
       * Language code (`th`, `pt-BR`).
       */
      language: string;
      /**
       * The texts to change; the others stay.
       */
      texts: TranslationSpec[];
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
      kind: "set_doc";
      /**
       * The app, a station, event, field, behavior, API or endpoint.
       */
      node: NodeRef;
      /**
       * Plain text; one `///` line per line.
       */
      text: string;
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
   * The tests of an app, as read from its tests file (A-66).
   */
  appTests: AppTests;
  /**
   * Command.
   */
  command: EditCommand;
  /**
   * Command result.
   */
  commandResult: CommandResult;
  /**
   * A generated diagram (A-35).
   */
  diagram: Diagram;
  /**
   * The diagrams a document has (A-35).
   */
  diagramRefs: DiagramRef[];
  /**
   * Generated documentation pages (A-35).
   */
  docFiles: DocFile[];
  /**
   * What the app does (A-35).
   */
  flow: FlowModel;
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
 * A tests file as read: its tests, or what is wrong with it.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "AppTests".
 */
export interface AppTests {
  /**
   * What is wrong, each with its place: `"Sign in", step 3: …`.
   */
  errors: string[];
  /**
   * The tests, in order. Those with a mistake are left out.
   */
  tests: AppTest[];
}
/**
 * One test of the app.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "AppTest".
 */
export interface AppTest {
  /**
   * Why it matters, if the author says so.
   */
  about?: string | null;
  /**
   * What it proves: `An order can be saved`.
   */
  name: string;
  /**
   * The scenario of `<app>.mocks.json` it runs with (default: the first).
   */
  scenario?: string | null;
  /**
   * What is done and checked, in order.
   */
  steps: TestStep[];
}
/**
 * One step, ready to run.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "TestStep".
 */
export interface TestStep {
  /**
   * It checks something; otherwise it does something.
   */
  check: boolean;
  /**
   * Other data: the files, the message, the expected value (`is`), the answer, or what was sent (`with`).
   */
  data?: {
    [k: string]: unknown;
  };
  /**
   * What it does or checks.
   */
  kind: TestStepKind;
  /**
   * Milliseconds of `wait`.
   */
  ms?: number | null;
  /**
   * Which one, when several fit (1 is the first).
   */
  nth?: number | null;
  /**
   * The widget, request, screen or place the step is about: a text the operator sees, or `#name`.
   */
  target?: string | null;
  /**
   * The text that is typed, chosen, scanned or looked for.
   */
  text?: string | null;
  /**
   * How often a request was sent.
   */
  times?: number | null;
  /**
   * The step in words: `Press "Save"`.
   */
  words: string;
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
 * A server connection (`api`) to create, or whose settings to change (matched by name).
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "ApiSpec".
 */
export interface ApiSpec {
  /**
   * Api name.
   */
  name: string;
  /**
   * Settings to write or remove; an existing api keeps every other setting.
   */
  settings?: SettingSpec[];
}
/**
 * A setting of a server connection (`timeout = 5s`) to write, or to remove with `exprSrc: null`.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "SettingSpec".
 */
export interface SettingSpec {
  /**
   * Expression source, or `null` to remove the setting.
   */
  exprSrc?: string | null;
  /**
   * Setting name (`base_url`, `auth`, `timeout`, `retry`, …).
   */
  name: string;
}
/**
 * A request (endpoint) of an api to create or replace (matched by name).
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "EndpointSpec".
 */
export interface EndpointSpec {
  /**
   * Explicit body mode (`json`, `multipart`, `form`).
   */
  bodyMode?: string | null;
  /**
   * `GET`, `POST`, `PUT`, `PATCH`, `DELETE` or `SSE`.
   */
  method: string;
  /**
   * Endpoint name.
   */
  name: string;
  /**
   * Parameters in order.
   */
  params?: ParamSpec[];
  /**
   * Path below the api's address (`/items/{serial}`).
   */
  path: string;
  /**
   * Type source of the answer.
   */
  responseSrc: string;
  /**
   * All settings of the endpoint.
   */
  settings?: PropSpec[];
}
/**
 * A parameter of a request.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "ParamSpec".
 */
export interface ParamSpec {
  /**
   * Explicit kind (`path`, `query`, `header`, `body`, `part`); `None` = the usual one.
   */
  kind?: string | null;
  /**
   * Parameter name.
   */
  name: string;
  /**
   * Type source.
   */
  typeSrc: string;
  /**
   * The server's own name (`as "If-Match"`); `None` = `name`.
   */
  wire?: string | null;
}
/**
 * A translation to write, or to take out with `translation: null` (A-68).
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "TranslationSpec".
 */
export interface TranslationSpec {
  /**
   * Key of the text, from the view.
   */
  key: string;
  /**
   * The translation as typed: `{1}` is a value of the text, other braces are themselves.
   */
  translation?: string | null;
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
   * What to do about it, in plain words (A-36).
   */
  help?: string | null;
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
   * Translations, one per language (A-68).
   */
  languages?: LanguageView[];
  /**
   * Stations in file order.
   */
  stations: StationView[];
  /**
   * Every text operators can read (A-68).
   */
  texts?: TextView[];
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
   * `///` description written above it, without the markers (A-35).
   */
  doc?: string | null;
  /**
   * Endpoints.
   */
  endpoints: EndpointView[];
  /**
   * Name.
   */
  name: string;
  /**
   * Node reference.
   */
  node: NodeRef;
  /**
   * Settings (`base_url`, `timeout`, …) in file order (A-49).
   */
  settings: PropView[];
  /**
   * Span.
   */
  span: Span;
}
/**
 * A request of an api.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "EndpointView".
 */
export interface EndpointView {
  /**
   * Explicit body mode (`json`, `multipart`, `form`).
   */
  bodyMode?: string | null;
  /**
   * `///` description written above it, without the markers (A-35).
   */
  doc?: string | null;
  /**
   * `GET`, `POST`, … or `SSE`.
   */
  method: string;
  /**
   * Name.
   */
  name: string;
  /**
   * Node reference.
   */
  node: NodeRef;
  /**
   * Parameters in order.
   */
  params: ParamView[];
  /**
   * Path below the api's address, without quotes.
   */
  path: string;
  /**
   * Type source of the answer.
   */
  responseSrc: string;
  /**
   * Settings that differ from the api's.
   */
  settings: PropView[];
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
 * A parameter of a request.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "ParamView".
 */
export interface ParamView {
  /**
   * Explicit kind (`path`, `query`, `header`, `body`, `part`).
   */
  kind?: string | null;
  /**
   * Name.
   */
  name: string;
  /**
   * Type source.
   */
  typeSrc: string;
  /**
   * The server's own name (`as "If-Match"`), if it has one.
   */
  wire?: string | null;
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
 * `app "Name" version "x" start S`.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "AppView".
 */
export interface AppView {
  /**
   * Main colour (`color = "…"`), without quotes (A-70).
   */
  color?: string | null;
  /**
   * How round corners are (`corners = "…"`), without quotes (A-70).
   */
  corners?: string | null;
  /**
   * `///` description written above it, without the markers (A-35).
   */
  doc?: string | null;
  /**
   * Language the app is written in (`language = "…"`), without quotes (A-68).
   */
  language?: string | null;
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
   * Name of the look (`theme = "…"`), without quotes (A-55).
   */
  theme?: string | null;
  /**
   * Version source (quoted).
   */
  versionSrc: string;
  /**
   * How the app's window opens (`window = "…"`), without quotes (A-80).
   */
  window?: string | null;
}
/**
 * Behavior instance.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "BehaviorView".
 */
export interface BehaviorView {
  /**
   * `///` description written above it, without the markers (A-35).
   */
  doc?: string | null;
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
 * A `config`, `global` or `local` field.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "FieldView".
 */
export interface FieldView {
  /**
   * `///` description written above it, without the markers (A-35).
   */
  doc?: string | null;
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
   * `///` description written above it, without the markers (A-35).
   */
  doc?: string | null;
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
   * `///` description written above it, without the markers (A-35).
   */
  doc?: string | null;
  /**
   * `when` guard source.
   */
  guardSrc?: string | null;
  /**
   * Each top-level guard condition in words (`the badge is empty`), in order (A-40).
   */
  guardWords?: string[];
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
  /**
   * The trigger in words (`When the badge scanner reads a code`, A-40).
   */
  triggerWords?: string;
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
   * Each top-level condition of a `when` / `else when` in words, in order (A-40).
   */
  condWords?: string[];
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
 * Translations into one language.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "LanguageView".
 */
export interface LanguageView {
  /**
   * Language code (`th`, `pt-BR`).
   */
  code: string;
  /**
   * Translated texts in file order.
   */
  texts: TranslationView[];
}
/**
 * One translated text.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "TranslationView".
 */
export interface TranslationView {
  /**
   * The text, as in [`TextView::key`].
   */
  key: string;
  /**
   * The text to read, as in [`TextView::text`].
   */
  text: string;
  /**
   * The translation as people type it: `{1}` is a value, other braces are themselves.
   */
  translation: string;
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
   * `///` description written above it, without the markers (A-35).
   */
  doc?: string | null;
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
 * A text operators can read.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "TextView".
 */
export interface TextView {
  /**
   * What its translations are found by.
   */
  key: string;
  /**
   * A language is complete only with this text. Codes, and texts that are kept in a value first, may do without.
   */
  needed: boolean;
  /**
   * The first screen that shows it; none for messages of the whole app.
   */
  station?: string | null;
  /**
   * The text to read, with `{1}`, `{2}` for its values.
   */
  text: string;
}
/**
 * A named declaration with only a source body.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "NamedView".
 */
export interface NamedView {
  /**
   * `///` description written above it, without the markers (A-35).
   */
  doc?: string | null;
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
 * A generated diagram.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "Diagram".
 */
export interface Diagram {
  /**
   * `TB` (top to bottom) or `LR` (left to right).
   */
  direction: string;
  /**
   * Arrows.
   */
  edges: DiagramEdge[];
  /**
   * `map`, `event:<path>`, `lanes:<station|@app>`, `state:<path>`, `input:<path>`.
   */
  id: string;
  /**
   * `map`, `event`, `lanes`, `state`, `input`.
   */
  kind: string;
  /**
   * Swimlanes, in order (empty for other kinds).
   */
  lanes?: DiagramLane[];
  /**
   * Boxes.
   */
  nodes: DiagramNode[];
  /**
   * `modern` or `official` (A-37): how Studio and Mermaid draw it. Official event flowcharts also ask only yes/no questions.
   */
  style?: string;
  /**
   * Title.
   */
  title: string;
}
/**
 * An arrow.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "DiagramEdge".
 */
export interface DiagramEdge {
  /**
   * Source node id.
   */
  from: string;
  /**
   * Text shown.
   */
  label?: string | null;
  /**
   * `solid` or `dashed` (answers, going back, optional paths).
   */
  style: string;
  /**
   * Target node id.
   */
  to: string;
}
/**
 * A swimlane.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "DiagramLane".
 */
export interface DiagramLane {
  /**
   * Identifier.
   */
  id: string;
  /**
   * Text shown.
   */
  label: string;
}
/**
 * A box.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "DiagramNode".
 */
export interface DiagramNode {
  /**
   * Source or extra text for a tooltip.
   */
  detail?: string | null;
  /**
   * The node that contains this one (collapsing it hides this one).
   */
  group?: string | null;
  /**
   * Identifier.
   */
  id: string;
  /**
   * Text shown.
   */
  label: string;
  /**
   * Swimlane id.
   */
  lane?: string | null;
  /**
   * The source it stands for (click to reveal).
   */
  node?: NodeRef | null;
  /**
   * `start`, `screen`, `event`, `action`, `call`, `decision`, `loop`, `goto`, `end`, `state`, `field`, `note`.
   */
  shape: string;
  /**
   * Where that source is in the text (problem markers).
   */
  span?: Span | null;
}
/**
 * One entry of [`index`]: a diagram that can be made for this app.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "DiagramRef".
 */
export interface DiagramRef {
  /**
   * `App` or the station it belongs to.
   */
  group: string;
  /**
   * Identifier.
   */
  id: string;
  /**
   * Kind.
   */
  kind: string;
  /**
   * Title.
   */
  title: string;
}
/**
 * A generated page: a file name inside `docs/` and its Markdown.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "DocFile".
 */
export interface DocFile {
  /**
   * File name (no folders), e.g. `README.md`, `screen-login.md`.
   */
  name: string;
  /**
   * Markdown text.
   */
  text: string;
}
/**
 * The app as a set of screens, events and calls.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "FlowModel".
 */
export interface FlowModel {
  /**
   * APIs and their endpoints.
   */
  apis: FlowApi[];
  /**
   * App-scoped behaviors.
   */
  behaviors: FlowBehavior[];
  /**
   * `config` fields (set per PC in `instancer.toml`).
   */
  config: FlowField[];
  /**
   * Description.
   */
  doc?: string | null;
  /**
   * Enums and their variants.
   */
  enums: FlowEnum[];
  /**
   * App-scoped events (run on every screen).
   */
  events: FlowEvent[];
  /**
   * `global` fields.
   */
  globals: FlowField[];
  /**
   * App name (unquoted), version and start station.
   */
  name: string;
  /**
   * Start.
   */
  start?: string | null;
  /**
   * Stations in file order.
   */
  stations: FlowStation[];
  /**
   * Version (unquoted).
   */
  version: string;
}
/**
 * An API.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "FlowApi".
 */
export interface FlowApi {
  /**
   * Description.
   */
  doc?: string | null;
  /**
   * Endpoints.
   */
  endpoints: FlowEndpoint[];
  /**
   * Name.
   */
  name: string;
  /**
   * Source node.
   */
  node: NodeRef;
  /**
   * Where it is in the text.
   */
  span: Span;
}
/**
 * `POST login(req: LoginRequest) "/auth/operator" -> Session`.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "FlowEndpoint".
 */
export interface FlowEndpoint {
  /**
   * Description.
   */
  doc?: string | null;
  /**
   * HTTP method.
   */
  method: string;
  /**
   * Name.
   */
  name: string;
  /**
   * Source node.
   */
  node: NodeRef;
  /**
   * Parameter list as written (`req: LoginRequest`).
   */
  params: string;
  /**
   * URL path.
   */
  path: string;
  /**
   * Result type as written.
   */
  returns: string;
  /**
   * Where it is in the text.
   */
  span: Span;
}
/**
 * A behavior instance (`KeyInput scanner`).
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "FlowBehavior".
 */
export interface FlowBehavior {
  /**
   * Description.
   */
  doc?: string | null;
  /**
   * Kind.
   */
  kind: string;
  /**
   * Name.
   */
  name: string;
  /**
   * Source node.
   */
  node: NodeRef;
  /**
   * Where it is in the text.
   */
  span: Span;
}
/**
 * A `config`, `global` or `local` field.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "FlowField".
 */
export interface FlowField {
  /**
   * Description.
   */
  doc?: string | null;
  /**
   * Init.
   */
  init?: string | null;
  /**
   * Name.
   */
  name: string;
  /**
   * Source node.
   */
  node: NodeRef;
  /**
   * `config.x`, `global.x` or `local.x`.
   */
  place: string;
  /**
   * Where it is in the text.
   */
  span: Span;
  /**
   * Ty.
   */
  type: string;
}
/**
 * An enum.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "FlowEnum".
 */
export interface FlowEnum {
  /**
   * Description.
   */
  doc?: string | null;
  /**
   * Name.
   */
  name: string;
  /**
   * Variant names.
   */
  variants: string[];
}
/**
 * An `on …` event.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "FlowEvent".
 */
export interface FlowEvent {
  /**
   * Description.
   */
  doc?: string | null;
  /**
   * `when` guard source.
   */
  guard?: string | null;
  /**
   * Text shown.
   */
  label?: string | null;
  /**
   * Source node.
   */
  node: NodeRef;
  /**
   * Concurrency policy.
   */
  policy: string;
  /**
   * Span.
   */
  span: Span;
  /**
   * Steps in order.
   */
  steps: FlowStep[];
  /**
   * The trigger and guard in words (`When the sign in button is pressed`, A-40).
   */
  summary: string;
  /**
   * What starts it.
   */
  trigger: FlowTrigger;
}
/**
 * One step of an event, in source order.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "FlowStep".
 */
export interface FlowStep {
  /**
   * Branches of `when` / arms of `match`, or the body of `for` as one branch.
   */
  branches?: FlowBranch[];
  /**
   * Calls made by this step itself (not by its branches).
   */
  calls?: FlowCall[];
  /**
   * `goto` target.
   */
  goto?: string | null;
  /**
   * `action`, `when` (a sub-event with branches), `match`, `for`.
   */
  kind: string;
  /**
   * Source node.
   */
  node: NodeRef;
  /**
   * `set place = value`.
   */
  set?: FlowSet | null;
  /**
   * Where it is in the text.
   */
  span: Span;
  /**
   * Source (leaf steps) or header (`match await Mes.login(…)`).
   */
  src: string;
  /**
   * `true` for `stop`.
   */
  stop?: boolean;
  /**
   * The step in words.
   */
  text: string;
}
/**
 * A branch or arm.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "FlowBranch".
 */
export interface FlowBranch {
  /**
   * Condition, pattern, `else` or the `for` header, as written.
   */
  label: string;
  /**
   * Source node.
   */
  node: NodeRef;
  /**
   * Where it is in the text.
   */
  span: Span;
  /**
   * Steps in order.
   */
  steps: FlowStep[];
}
/**
 * A call to an endpoint, a behavior action or a built-in service.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "FlowCall".
 */
export interface FlowCall {
  /**
   * The result is awaited.
   */
  awaited: boolean;
  /**
   * `api`, `behavior` or `service`.
   */
  kind: string;
  /**
   * `Mes.login`, `scanner.stop`, `audio.play`.
   */
  target: string;
}
/**
 * `set place = value` (or `+=` / `-=`).
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "FlowSet".
 */
export interface FlowSet {
  /**
   * `=`, `+=` or `-=`.
   */
  op: string;
  /**
   * Assigned place.
   */
  place: string;
  /**
   * Value source.
   */
  value: string;
}
/**
 * What starts an event.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "FlowTrigger".
 */
export interface FlowTrigger {
  /**
   * `widget`, `behavior`, `station`, `change` or `other`.
   */
  kind: string;
  /**
   * The trigger member (`click`, `scan`, `enter`); empty for a change.
   */
  member: string;
  /**
   * The widget id, behavior name, `station`, or the changed place.
   */
  source: string;
  /**
   * The behavior's kind (`KeyInput`) or the widget's kind (`Button`).
   */
  sourceKind?: string | null;
  /**
   * Source as written (`badge_scanner.scan(code)`).
   */
  src: string;
}
/**
 * A station (screen).
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "FlowStation".
 */
export interface FlowStation {
  /**
   * Behaviors.
   */
  behaviors: FlowBehavior[];
  /**
   * Description.
   */
  doc?: string | null;
  /**
   * Events.
   */
  events: FlowEvent[];
  /**
   * Stations this one can go to, in first-seen order.
   */
  goesTo: string[];
  /**
   * `InputFlow` behaviors and their steps.
   */
  inputFlows: FlowInput[];
  /**
   * `local` fields.
   */
  locals: FlowField[];
  /**
   * Name.
   */
  name: string;
  /**
   * Source node.
   */
  node: NodeRef;
  /**
   * Where it is in the text.
   */
  span: Span;
  /**
   * `title = …` text when it is a plain string, else the source.
   */
  title?: string | null;
  /**
   * Widgets with an `#id`, in layout order.
   */
  widgets: FlowWidget[];
}
/**
 * An `InputFlow`.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "FlowInput".
 */
export interface FlowInput {
  /**
   * Steps that move on by themselves when their value is complete.
   */
  auto: string[];
  /**
   * Backspace in an empty field goes back a step (`back_on_empty`, on unless `false`).
   */
  backOnEmpty: boolean;
  /**
   * Name.
   */
  name: string;
  /**
   * Source node.
   */
  node: NodeRef;
  /**
   * Where it is in the text.
   */
  span: Span;
  /**
   * Widget ids in order.
   */
  steps: string[];
}
/**
 * A widget with an `#id`.
 *
 * This interface was referenced by `EditContract`'s JSON-Schema
 * via the `definition` "FlowWidget".
 */
export interface FlowWidget {
  /**
   * Identifier.
   */
  id: string;
  /**
   * Kind.
   */
  kind: string;
  /**
   * `label:` or `text:` when it is a plain string.
   */
  label?: string | null;
  /**
   * Source node.
   */
  node: NodeRef;
  /**
   * Where it is in the text.
   */
  span: Span;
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
