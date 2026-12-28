/**
 * `@gembarq/studio-ide` — Gembarq Studio (RFC-001 §8): the engine worker client, the
 * `DocumentStore` (single source of truth and undo stack for one document), the CodeMirror 6
 * text view with semantic highlighting and quick fixes, the project tree, Inspector, Layout Canvas
 * and Event Sheet models,
 * and the host interface for files. Svelte components live in `@gembarq/studio-ide/svelte`.
 */
import { createMockSimInfo } from "@gembarq/mock-sim";
import { describeRenderer } from "@gembarq/runtime-svelte";

export { LocalEngineClient, type EngineClient, type WasmEngineModule } from "./engine/client.js";
export { serveEngine, WorkerEngineClient, type Endpoint, type EngineRequest, type EngineResponse } from "./engine/rpc.js";
export {
  DocumentStore,
  type ChangeOrigin,
  type DocumentStoreOptions,
  type FormatOutcome,
  type StoreEvent,
  type TextChange,
} from "./document/store.js";
export { applyEdits, diffText, invertEdits, mapEdits, mapPos } from "./document/edits.js";
export { createTextView, describeSymbol, type TextView, type TextViewOptions } from "./editor/text-view.js";
export { semanticHighlighting, setSemanticTokens, tokenRanges, type TokenRange } from "./editor/semantic.js";
export { toLintDiagnostics } from "./editor/diagnostics.js";
export { keepsOwnMenu } from "./ui/context-menu.js";
export { texts, tr } from "./i18n/index.js";
export { ancestorKeys, buildOutline, indexView, selectionAt, type OutlineItem, type Selection } from "./model/outline.js";
export {
  BREAKPOINTS,
  designIr,
  dropIndex,
  effectiveSpan,
  moveIndex,
  palette,
  parseSpan,
  setSpan,
  widgetParent,
  zipWidgets,
  type Breakpoint,
  type PaletteItem,
  type SpanValue,
} from "./model/canvas.js";
export { joinConditions, policyLabel, segments, splitConditions, stmtMoveIndex, type Segment, type StmtSlot } from "./model/sheet.js";
export { fromWire, previewFields, toWire, type PreviewControl, type PreviewField } from "./model/state-preview.js";
export {
  behaviorKinds,
  behaviorPropRows,
  isIdentifier,
  widgetPropRows,
  writableByOptions,
  type PropRow,
} from "./model/inspector.js";
export {
  PREVIEW_KEYS,
  PreviewSession,
  previewConfig,
  type PreviewCommand,
  type PreviewLoad,
  type PreviewStatus,
  type TraceRow,
} from "./preview/session.js";
export { openBrowserPlayWindow, playChannel, playId, playUrl, type OpenPlayWindow, type PlayWindow, type PlayWindowRequest } from "./preview/play-window.js";
export { PreviewClient, servePreview, type FromFrame, type ToFrame } from "./preview/frame.js";
export {
  BrowserStudioHost,
  MemoryStudioHost,
  assertLoopback,
  chatEndpoint,
  isLoopbackUrl,
  type ChatRequest,
  dirOf,
  packageNameFor,
  projectRequestProblem,
  textHash,
  type CreateProjectRequest,
  type PublishRequest,
  type PublishResult,
  type PublishTarget,
  type SigningKey,
  type KeyTrust,
  type TrustFileWrite,
  type DocFile,
  type ExternalChange,
  type SaveResult,
  type AssetFile,
  type StudioFile,
  type StudioHost,
  type StudioSize,
  type StudioUpdates,
  type UpdateFailure,
  type UpdateOffer,
  type TestServer,
  type TestServerInput,
  type TestSignIn,
} from "./host.js";
export {
  DEFAULT_HELPER,
  chatBody,
  eventAt,
  extractCode,
  replyText,
  runHelper,
  scopeHeader,
  type ChatMessage,
  type HelperAttempt,
  type HelperResult,
  type HelperSettings,
} from "./model/helper.js";
export { pretendUpdates } from "./model/updates.js";
export type { StudioApi, StudioExample } from "./ui/api.js";
export {
  cleanAppName,
  newAppSource,
  projectNameProblem,
  projectSlug,
  scaffoldProject,
  type ProjectFile,
  type ProjectScaffold,
} from "./model/project.js";

/** What Studio is built on (renderer themes for Preview, mock host kind). */
export function describeStudio(): {
  readonly rendererThemes: readonly string[];
  readonly mockHostKind: string;
} {
  return {
    rendererThemes: describeRenderer().themes,
    mockHostKind: createMockSimInfo().host.kind,
  };
}
