/**
 * `@gembarq/ir-types/edit` — the Gembarq Studio edit-engine contract (RFC-001 §8.3).
 *
 * The data types are generated from `crates/gembarq-edit` (`edit.generated.ts`). This module adds
 * a typed facade over the `gembarq-wasm` `Engine` class, whose methods exchange JSON strings.
 * All offsets are UTF-16 code units, the same as JavaScript strings and CodeMirror.
 */

import type {
  CommandResult,
  Diagram,
  DiagramRef,
  AppTests,
  DocFile,
  EditCommand,
  FlowModel,
  NodeRef,
  Rejected,
  Snapshot,
  Span,
  SymbolInfo,
  TextEdit,
  TextResult,
  TokenLegend,
} from "./edit.generated.js";

export type * from "./edit.generated.js";

/** The raw `gembarq-wasm` `Engine` instance (JSON strings in and out). */
export interface WasmEditEngine {
  open(uri: string, text: string): string;
  close(uri: string): boolean;
  text(uri: string): string | undefined;
  snapshot(uri: string): string | undefined;
  apply_text(uri: string, baseVersion: number, editsJson: string): string;
  apply_command(uri: string, baseVersion: number, commandJson: string): string;
  format(uri: string, rangeJson: string): string;
  build(uri: string, sourceFile: string): string | undefined;
  resolve(uri: string, nodeJson: string): string | undefined;
  node_at(uri: string, at: number): string | undefined;
  symbol_at(uri: string, at: number): string | undefined;
  flow(uri: string): string | undefined;
  diagram_index(uri: string): string | undefined;
  diagram(uri: string, id: string, collapsedJson: string, style?: string): string | undefined;
  diagram_mermaid(uri: string, id: string, collapsedJson: string, style?: string): string | undefined;
  docs(uri: string, file: string, mocks: string, tests: string, style?: string): string | undefined;
  read_tests(text: string): string;
  explain(code: string): string | undefined;
  set_texts(textsJson: string): void;
}

/** Texts of the files next to an app that its docs use. */
export interface DocsNear {
  /** `<app>.mocks.json` */
  readonly mocks?: string | undefined;
  /** `<app>.tests.json` (A-66) */
  readonly tests?: string | undefined;
}

/** Result of {@link EditEngine.format}. */
/**
 * How diagrams are drawn (A-37): `modern` (Studio's look) or `official` (a classic flowchart:
 * standard symbols in black and white, yes/no questions, lines from a diamond's corners).
 */
export type DiagramStyle = "modern" | "official";

export type FormatResult = { ok: true; edits: TextEdit[] } | Rejected;

/** Typed wrapper over {@link WasmEditEngine}. */
export class EditEngine {
  constructor(private readonly raw: WasmEditEngine) {}

  /** Opens (or re-opens) a document. */
  open(uri: string, text: string): Snapshot {
    return JSON.parse(this.raw.open(uri, text)) as Snapshot;
  }

  /** Closes a document. */
  close(uri: string): boolean {
    return this.raw.close(uri);
  }

  /** Current text of a document. */
  text(uri: string): string | undefined {
    return this.raw.text(uri);
  }

  /** Current snapshot of a document. */
  snapshot(uri: string): Snapshot | undefined {
    const s = this.raw.snapshot(uri);
    return s === undefined ? undefined : (JSON.parse(s) as Snapshot);
  }

  /** Applies text-view edits made against `baseVersion`. */
  applyText(uri: string, baseVersion: number, edits: TextEdit[]): TextResult {
    return JSON.parse(this.raw.apply_text(uri, baseVersion, JSON.stringify(edits))) as TextResult;
  }

  /** Applies a visual-pane command made against `baseVersion`. */
  applyCommand(uri: string, baseVersion: number, cmd: EditCommand): CommandResult {
    return JSON.parse(
      this.raw.apply_command(uri, baseVersion, JSON.stringify(cmd)),
    ) as CommandResult;
  }

  /** Formatting edits for the whole document or a range (the document is not changed). */
  format(uri: string, range?: Span): FormatResult {
    return JSON.parse(this.raw.format(uri, range ? JSON.stringify(range) : "")) as FormatResult;
  }

  /** Span of a node reference, if it still resolves. */
  resolve(uri: string, node: NodeRef): Span | undefined {
    const s = this.raw.resolve(uri, JSON.stringify(node));
    return s === undefined ? undefined : (JSON.parse(s) as Span);
  }

  /** Innermost addressable node at an offset. */
  nodeAt(uri: string, at: number): NodeRef | undefined {
    const s = this.raw.node_at(uri, at);
    return s === undefined ? undefined : (JSON.parse(s) as NodeRef);
  }

  /** Symbol at an offset with all its occurrences. */
  symbolAt(uri: string, at: number): SymbolInfo | undefined {
    const s = this.raw.symbol_at(uri, at);
    return s === undefined ? undefined : (JSON.parse(s) as SymbolInfo);
  }

  /** The app as a graph of screens, events, steps and calls (A-35). */
  flow(uri: string): FlowModel | undefined {
    const s = this.raw.flow(uri);
    return s === undefined ? undefined : (JSON.parse(s) as FlowModel);
  }

  /** The diagrams a document has: app map, swimlanes, event flowcharts, states, field orders. */
  diagramIndex(uri: string): DiagramRef[] | undefined {
    const s = this.raw.diagram_index(uri);
    return s === undefined ? undefined : (JSON.parse(s) as DiagramRef[]);
  }

  /** One diagram by id, with the named groups folded, in a style (A-37). */
  diagram(uri: string, id: string, collapsed: readonly string[] = [], style: DiagramStyle = "modern"): Diagram | undefined {
    const s = this.raw.diagram(uri, id, JSON.stringify(collapsed), style);
    return s === undefined ? undefined : (JSON.parse(s) as Diagram);
  }

  /** Mermaid flowchart text of a diagram, with the named groups folded. */
  diagramMermaid(uri: string, id: string, collapsed: readonly string[] = [], style: DiagramStyle = "modern"): string | undefined {
    return this.raw.diagram_mermaid(uri, id, JSON.stringify(collapsed), style);
  }

  /** The `gembarq-c explain` page (Markdown) for a diagnostic code (A-36). */
  explain(code: string): string | undefined {
    return this.raw.explain(code);
  }

  /** Markdown documentation pages (what `gembarq-c doc` writes), or `undefined` if not open. */
  docs(uri: string, file: string, near: DocsNear = {}, style: DiagramStyle = "modern"): DocFile[] | undefined {
    const json = this.raw.docs(uri, file, near.mocks ?? "", near.tests ?? "", style);
    return json === undefined ? undefined : (JSON.parse(json) as DocFile[]);
  }

  /** The tests in the text of `<app>.tests.json`, and what is wrong with the file (A-66). */
  readTests(text: string): AppTests {
    return JSON.parse(this.raw.read_tests(text)) as AppTests;
  }

  /**
   * Words events, diagrams and test steps with these translations from now on (A-69); none is
   * English. {@link applyText} without edits gives a snapshot with the new words.
   */
  setTexts(texts: Readonly<Record<string, string>>): void {
    this.raw.set_texts(JSON.stringify(texts));
  }
}

/** Parses the legend returned by the WASM `Engine.legend()`. */
export function parseLegend(json: string): TokenLegend {
  return JSON.parse(json) as TokenLegend;
}
