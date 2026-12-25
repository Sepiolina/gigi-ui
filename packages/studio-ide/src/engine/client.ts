import {
  EditEngine,
  parseLegend,
  type CommandResult,
  type Diagram,
  type DiagramRef,
  type DiagramStyle,
  type AppTests,
  type DocFile,
  type DocsNear,
  type EditCommand,
  type FormatResult,
  type NodeRef,
  type Snapshot,
  type Span,
  type SymbolInfo,
  type TextEdit,
  type TextResult,
  type TokenLegend,
  type WasmEditEngine,
} from "@gembarq/ir-types/edit";

/**
 * Asynchronous view of the `gembarq-wasm` edit engine (RFC-001 §8.1). In Studio the engine runs
 * in a Web Worker ({@link WorkerEngineClient}); tests and Node tools run it in-process
 * ({@link LocalEngineClient}). Requests are answered in the order they are sent.
 */
export interface EngineClient {
  /** Token type and modifier names for `Snapshot.semanticTokens`. */
  legend(): Promise<TokenLegend>;
  open(uri: string, text: string): Promise<Snapshot>;
  close(uri: string): Promise<boolean>;
  applyText(uri: string, baseVersion: number, edits: TextEdit[]): Promise<TextResult>;
  applyCommand(uri: string, baseVersion: number, cmd: EditCommand): Promise<CommandResult>;
  format(uri: string, range?: Span): Promise<FormatResult>;
  resolve(uri: string, node: NodeRef): Promise<Span | undefined>;
  nodeAt(uri: string, at: number): Promise<NodeRef | undefined>;
  symbolAt(uri: string, at: number): Promise<SymbolInfo | undefined>;
  /** `build_json` payload (IR + digest) of the current text, used by Preview (PR-16). */
  build(uri: string, sourceFile: string): Promise<string | undefined>;
  /** The diagrams the current text has (A-35). */
  diagramIndex(uri: string): Promise<DiagramRef[] | undefined>;
  /** One diagram, with the named groups folded. */
  diagram(uri: string, id: string, collapsed?: string[], style?: DiagramStyle): Promise<Diagram | undefined>;
  /** Mermaid text of one diagram, with the named groups folded. */
  diagramMermaid(uri: string, id: string, collapsed?: string[], style?: DiagramStyle): Promise<string | undefined>;
  /** What a diagnostic code means, with an example and the fix (Markdown, A-36). */
  explain(code: string): Promise<string | undefined>;
  /** Markdown documentation pages for the document (A-35). */
  docs(uri: string, file: string, near?: DocsNear, style?: DiagramStyle): Promise<DocFile[] | undefined>;
  /** The tests in the text of a tests file, with each step in words (A-66). */
  readTests(text: string): Promise<AppTests>;
  /**
   * The language of what the engine words: events, conditions, diagrams and test steps (A-69).
   * Open documents get their new words with `DocumentStore.reword`.
   */
  setTexts(texts: Readonly<Record<string, string>>): Promise<void>;
  /** Stops the worker, if any. */
  dispose(): void;
}

/** Method names of {@link EngineClient} that cross the worker boundary. */
export type EngineMethod = Exclude<keyof EngineClient, "dispose">;

/** The raw WASM `Engine` plus its static legend, as exported by `gembarq-wasm`. */
export interface WasmEngineModule {
  Engine: { new (): WasmEditEngine; legend(): string };
}

/** Runs the engine on the calling thread. */
export class LocalEngineClient implements EngineClient {
  private readonly engine: EditEngine;
  private readonly raw: WasmEditEngine;
  private readonly legendJson: string;

  constructor(wasm: WasmEngineModule) {
    this.raw = new wasm.Engine();
    this.engine = new EditEngine(this.raw);
    this.legendJson = wasm.Engine.legend();
  }

  /** Synchronous text of a document (tests). */
  textOf(uri: string): string | undefined {
    return this.engine.text(uri);
  }

  legend(): Promise<TokenLegend> {
    return Promise.resolve(parseLegend(this.legendJson));
  }
  open(uri: string, text: string): Promise<Snapshot> {
    return run(() => this.engine.open(uri, text));
  }
  close(uri: string): Promise<boolean> {
    return run(() => this.engine.close(uri));
  }
  applyText(uri: string, baseVersion: number, edits: TextEdit[]): Promise<TextResult> {
    return run(() => this.engine.applyText(uri, baseVersion, edits));
  }
  applyCommand(uri: string, baseVersion: number, cmd: EditCommand): Promise<CommandResult> {
    return run(() => this.engine.applyCommand(uri, baseVersion, cmd));
  }
  format(uri: string, range?: Span): Promise<FormatResult> {
    return run(() => this.engine.format(uri, range));
  }
  resolve(uri: string, node: NodeRef): Promise<Span | undefined> {
    return run(() => this.engine.resolve(uri, node));
  }
  nodeAt(uri: string, at: number): Promise<NodeRef | undefined> {
    return run(() => this.engine.nodeAt(uri, at));
  }
  symbolAt(uri: string, at: number): Promise<SymbolInfo | undefined> {
    return run(() => this.engine.symbolAt(uri, at));
  }
  build(uri: string, sourceFile: string): Promise<string | undefined> {
    return run(() => this.raw.build(uri, sourceFile));
  }
  diagramIndex(uri: string): Promise<DiagramRef[] | undefined> {
    return run(() => this.engine.diagramIndex(uri));
  }
  diagram(uri: string, id: string, collapsed: string[] = [], style: DiagramStyle = "modern"): Promise<Diagram | undefined> {
    return run(() => this.engine.diagram(uri, id, collapsed, style));
  }
  diagramMermaid(uri: string, id: string, collapsed: string[] = [], style: DiagramStyle = "modern"): Promise<string | undefined> {
    return run(() => this.engine.diagramMermaid(uri, id, collapsed, style));
  }

  explain(code: string): Promise<string | undefined> {
    return run(() => this.engine.explain(code));
  }

  docs(uri: string, file: string, near: DocsNear = {}, style: DiagramStyle = "modern"): Promise<DocFile[] | undefined> {
    return run(() => this.engine.docs(uri, file, near, style));
  }

  readTests(text: string): Promise<AppTests> {
    return run(() => this.engine.readTests(text));
  }
  setTexts(texts: Readonly<Record<string, string>>): Promise<void> {
    return run(() => this.engine.setTexts(texts));
  }
  dispose(): void {}
}

function run<T>(f: () => T): Promise<T> {
  try {
    return Promise.resolve(f());
  } catch (e) {
    return Promise.reject(e instanceof Error ? e : new Error(String(e)));
  }
}
