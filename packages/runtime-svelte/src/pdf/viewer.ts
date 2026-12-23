/**
 * The PDF viewer behind `PdfView` (A-56): Mozilla's pdf.js, the engine and viewer of Firefox, with
 * zoom around the pointer, pinch, drag to move, and search. It draws only the pages near the
 * screen, and draws them again after a zoom, so text and lines stay sharp.
 *
 * This module is loaded when a screen first shows a document; it must not be imported eagerly.
 */
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
import { EventBus, FindState, PDFFindController, PDFLinkService, PDFViewer } from "pdfjs-dist/legacy/web/pdf_viewer.mjs";
import "./pdf-view.css";

const PIECE = 256 * 1024;
/** Smallest and largest zoom: 25% and 800%. */
export const MIN_SCALE = 0.25;
export const MAX_SCALE = 8;

/** What the zoom follows when the space changes. */
export type Fit = "width" | "page";
/** How a document opens: `auto` picks one of the two for the space there is, each time it changes. */
export type StartFit = Fit | "auto";

/**
 * The fit `auto` picks: a whole page where it stays readable (three quarters of the real size) or
 * where filling the width would hardly make it larger, else the width.
 */
export function autoFit(box: { readonly width: number; readonly height: number }, page: { readonly width: number; readonly height: number }): Fit {
  const wide = box.width / page.width;
  const whole = Math.min(wide, box.height / page.height);
  return whole >= 0.75 || whole >= wide * 0.85 ? "page" : "width";
}

/** Where the bytes come from. */
export interface PdfBytes {
  readonly size: number;
  read(offset: number, length: number): Promise<Uint8Array>;
}

export interface PdfViewEvents {
  readonly opened: (pages: number) => void;
  readonly page: (page: number) => void;
  /** Zoom as a share of the real size, and the fit it follows, if it does. */
  readonly scale: (scale: number, fit: Fit | null) => void;
  readonly found: (r: { readonly current: number; readonly total: number; readonly searching: boolean }) => void;
  readonly failed: (message: string) => void;
}

/** Reads the document piece by piece, as pdf.js asks for it. */
class PieceReader extends pdfjs.PDFDataRangeTransport {
  private stopped = false;

  constructor(
    private readonly bytes: PdfBytes,
    first: Uint8Array,
    private readonly onError: (e: unknown) => void,
  ) {
    super(bytes.size, first);
  }

  override requestDataRange(begin: number, end: number): void {
    void this.fetch(begin, end).catch((e: unknown) => {
      if (!this.stopped) this.onError(e);
    });
  }

  private async fetch(begin: number, end: number): Promise<void> {
    const out = new Uint8Array(end - begin);
    let at = 0;
    while (at < out.length) {
      const piece = await this.bytes.read(begin + at, out.length - at);
      if (this.stopped) return;
      if (piece.length === 0) throw new Error("the file ended early");
      out.set(piece, at);
      at += piece.length;
    }
    this.onDataRange(begin, out);
  }

  override abort(): void {
    this.stopped = true;
  }
}

/** Why a document did not open, for the operator. */
export function readableProblem(e: unknown): string {
  const name = e instanceof Error ? e.name : "";
  if (name === "PasswordException") return "This PDF is locked with a password.";
  if (name === "InvalidPDFException") return "This file is not a PDF, or it is damaged.";
  return "The document could not be read.";
}

export class PdfDocumentView {
  private readonly bus = new EventBus();
  private readonly links: PDFLinkService;
  private readonly viewer: PDFViewer;
  private readonly stop = new AbortController();
  private readonly pinch: pdfjs.TouchManager;
  private readonly resize: ResizeObserver;
  private task: pdfjs.PDFDocumentLoadingTask | null = null;
  private fit: StartFit | null = "auto";
  /** The fit a double press and Ctrl+0 go back to. */
  private startFit: StartFit = "auto";
  private firstPage = 1;
  private wheel = 1;
  private query = "";

  constructor(
    private readonly box: HTMLDivElement,
    pages: HTMLDivElement,
    private readonly on: PdfViewEvents,
    base: string,
  ) {
    pdfjs.GlobalWorkerOptions.workerSrc = `${base}pdf.worker.min.mjs`;
    this.base = base;
    this.links = new PDFLinkService({ eventBus: this.bus });
    // Links inside the document work; ones to web pages would leave the app.
    this.links.externalLinkEnabled = false;
    const find = new PDFFindController({ eventBus: this.bus, linkService: this.links });
    this.viewer = new PDFViewer({
      container: box,
      viewer: pages,
      eventBus: this.bus,
      linkService: this.links,
      findController: find,
      annotationMode: pdfjs.AnnotationMode.ENABLE,
      annotationEditorMode: pdfjs.AnnotationEditorType.DISABLE,
      removePageBorders: true,
      enableAutoLinking: false,
      enableSelectionRendering: false,
    });
    this.links.setViewer(this.viewer);
    this.listen();
    this.pinch = new pdfjs.TouchManager({
      container: box,
      onPinching: (origin: [number, number], before: number, now: number) => this.zoomBy(now / before, origin),
      signal: this.stop.signal,
    });
    this.resize = new ResizeObserver(() => this.refit());
    this.resize.observe(box);
    this.bindPointer();
  }

  private readonly base: string;

  private listen(): void {
    this.bus.on("pagesinit", () => {
      this.applyFit();
      if (this.firstPage > 1) this.viewer.currentPageNumber = this.firstPage;
      this.on.opened(this.viewer.pagesCount);
    });
    this.bus.on("pagechanging", (e: { pageNumber: number }) => this.on.page(e.pageNumber));
    this.bus.on("scalechanging", (e: { scale: number }) => this.on.scale(e.scale, this.fitNow()));
    const count = (m: { current: number; total: number } | undefined, searching: boolean) =>
      this.on.found({ current: m?.current ?? 0, total: m?.total ?? 0, searching });
    this.bus.on("updatefindmatchescount", (e: { matchesCount: { current: number; total: number } }) => count(e.matchesCount, false));
    this.bus.on("updatefindcontrolstate", (e: { state: number; matchesCount: { current: number; total: number } }) =>
      count(e.matchesCount, e.state === FindState.PENDING),
    );
  }

  /** Opens a document, starting at `page`. The one before it goes away. */
  async open(bytes: PdfBytes, page: number, fit: StartFit): Promise<void> {
    await this.close();
    this.firstPage = page;
    this.fit = this.startFit = fit;
    let task: pdfjs.PDFDocumentLoadingTask | null = null;
    const fail = (message: string): void => {
      if (this.stop.signal.aborted || (task !== null && this.task !== task)) return;
      this.on.failed(message);
    };
    try {
      if (bytes.size === 0) return fail("This file is empty.");
      const first = await bytes.read(0, Math.min(PIECE, bytes.size));
      if (this.stop.signal.aborted) return;
      const range = new PieceReader(bytes, first, () => {
        fail("The document could not be read.");
        void this.close();
      });
      task = pdfjs.getDocument({
        range,
        rangeChunkSize: PIECE,
        // Pages are read when they come near the screen, so a large manual opens at once.
        disableAutoFetch: true,
        disableStream: true,
        cMapUrl: `${this.base}cmaps/`,
        standardFontDataUrl: `${this.base}standard_fonts/`,
        wasmUrl: `${this.base}decoders/`,
        useWasm: false,
        enableXfa: false,
        verbosity: pdfjs.VerbosityLevel.ERRORS,
      });
      this.task = task;
      const doc = await task.promise;
      if (this.task !== task) return;
      this.viewer.setDocument(doc);
      this.links.setDocument(doc);
    } catch (e) {
      fail(readableProblem(e));
    }
  }

  /** Closes the document and stops its worker. */
  async close(): Promise<void> {
    const task = this.task;
    this.task = null;
    this.query = "";
    if (!task) return;
    // The typings leave out that `null` closes the document.
    (this.viewer.setDocument as (d: unknown) => void)(null);
    this.links.setDocument(null);
    await task.destroy();
  }

  destroy(): void {
    this.stop.abort();
    this.resize.disconnect();
    this.pinch.destroy();
    void this.close();
  }

  get page(): number {
    return this.viewer.currentPageNumber;
  }

  goTo(page: number): void {
    const last = this.viewer.pagesCount;
    if (last > 0) this.viewer.currentPageNumber = Math.min(Math.max(1, Math.round(page)), last);
  }

  // --- Zoom ---

  /** Back to how the document opened. */
  resetFit(): void {
    this.setFit(this.startFit);
  }

  setFit(fit: StartFit): void {
    this.fit = fit;
    const { page } = this;
    this.applyFit();
    // The whole page means this one, not the end of one and the start of the next.
    if (this.fitNow() === "page" && this.viewer.pagesCount > 0) this.viewer.scrollPageIntoView({ pageNumber: page });
  }

  /** The fit in use, with `auto` worked out for the open page and the space there is. */
  private fitNow(): Fit | null {
    if (this.fit !== "auto") return this.fit;
    const view = this.viewer.pagesCount > 0 ? this.viewer.getPageView(this.page - 1) : undefined;
    if (!view) return "width";
    return autoFit({ width: this.box.clientWidth, height: this.box.clientHeight }, { width: view.width / view.scale, height: view.height / view.scale });
  }

  private applyFit(): void {
    const fit = this.fitNow();
    if (fit) this.viewer.currentScaleValue = fit === "width" ? "page-width" : "page-fit";
  }

  /** Keeps a fitted page fitted when the box changes size; a chosen zoom stays. */
  private refit(): void {
    if (this.box.clientWidth === 0) return;
    if (this.fit) this.applyFit();
    this.viewer.update();
  }

  /** One step of the zoom buttons, around the middle. */
  zoomStep(dir: 1 | -1): void {
    const r = this.box.getBoundingClientRect();
    this.zoomBy(dir > 0 ? 1.25 : 0.8, [r.left + r.width / 2, r.top + r.height / 2], 0);
  }

  realSize(): void {
    this.fit = null;
    this.viewer.currentScale = 1;
  }

  /**
   * Zooms by `factor`, keeping the point at `at` (in window coordinates) where it is. The page is
   * stretched at once and drawn sharp again when the zooming pauses.
   */
  private zoomBy(factor: number, at: readonly [number, number], drawingDelay = 300): void {
    const now = this.viewer.currentScale;
    // Tiny steps of a touchpad add up until they make a whole percent.
    this.wheel *= factor;
    const next = Math.round(Math.min(MAX_SCALE, Math.max(MIN_SCALE, now * this.wheel)) * 100) / 100;
    if (next === now) {
      if (next === MIN_SCALE || next === MAX_SCALE) this.wheel = 1;
      return;
    }
    this.wheel = 1;
    this.fit = null;
    const r = this.box.getBoundingClientRect();
    // pdf.js wants the point in the box's own offset coordinates.
    const origin = [at[0] - r.left + this.box.offsetLeft, at[1] - r.top + this.box.offsetTop];
    this.viewer.updateScale({ scaleFactor: next / now, origin, ...(drawingDelay > 0 ? { drawingDelay } : {}) });
  }

  rotate(): void {
    this.viewer.pagesRotation = (this.viewer.pagesRotation + 90) % 360;
    this.applyFit();
  }

  // --- Search ---

  find(query: string, dir: "first" | "next" | "previous" = "first"): void {
    const again = dir !== "first" && query === this.query;
    this.query = query;
    this.bus.dispatch("find", {
      source: this,
      type: again ? "again" : "",
      query,
      caseSensitive: false,
      entireWord: false,
      highlightAll: true,
      findPrevious: dir === "previous",
      matchDiacritics: false,
    });
  }

  endFind(): void {
    this.query = "";
    this.bus.dispatch("findbarclose", { source: this });
  }

  // --- Mouse ---

  private bindPointer(): void {
    const { signal } = this.stop;
    this.box.addEventListener(
      "wheel",
      (e) => {
        if (!e.ctrlKey && !e.metaKey) return;
        e.preventDefault();
        // A touchpad pinch arrives as many small steps, a mouse wheel as few large ones.
        const px = e.deltaMode === 0 ? e.deltaY : e.deltaY * 40;
        this.zoomBy(Math.abs(px) < 40 ? Math.exp(-px / 100) : px < 0 ? 1.15 : 1 / 1.15, [e.clientX, e.clientY]);
      },
      { passive: false, signal },
    );

    // Drag to move, like a sheet on a desk. Fingers scroll the box by themselves.
    let from: { x: number; y: number; left: number; top: number; id: number; moved: boolean } | null = null;
    this.box.addEventListener(
      "pointerdown",
      (e) => {
        if (e.pointerType === "touch" || (e.button !== 0 && e.button !== 1)) return;
        const r = this.box.getBoundingClientRect();
        // The scroll bars belong to the browser.
        if (e.clientX - r.left >= this.box.clientWidth || e.clientY - r.top >= this.box.clientHeight) return;
        e.preventDefault();
        this.box.focus({ preventScroll: true });
        from = { x: e.clientX, y: e.clientY, left: this.box.scrollLeft, top: this.box.scrollTop, id: e.pointerId, moved: false };
      },
      { signal },
    );
    this.box.addEventListener(
      "pointermove",
      (e) => {
        if (!from || e.pointerId !== from.id) return;
        const dx = e.clientX - from.x;
        const dy = e.clientY - from.y;
        if (!from.moved) {
          // A short press is a click, so links in the document still work.
          if (Math.hypot(dx, dy) < 4) return;
          from.moved = true;
          this.box.setPointerCapture(e.pointerId);
          this.box.classList.add("dragging");
        }
        this.box.scrollTo({ left: from.left - dx, top: from.top - dy, behavior: "instant" });
      },
      { signal },
    );
    const end = (): void => {
      from = null;
      this.box.classList.remove("dragging");
    };
    for (const type of ["pointerup", "pointercancel", "lostpointercapture"] as const) this.box.addEventListener(type, end, { signal });

    // Double-click or double-tap: a closer look at that spot, and back.
    this.box.addEventListener(
      "dblclick",
      (e) => {
        if (this.fit) this.zoomBy(2, [e.clientX, e.clientY], 0);
        else this.resetFit();
      },
      { signal },
    );
  }
}
