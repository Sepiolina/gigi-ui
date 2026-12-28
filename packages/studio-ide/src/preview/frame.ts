import { said, tr } from "../i18n/index.js";
import type { HttpRequestSpec, HttpResponse } from "@gembarq/host-bridge";
import type { CallDetail } from "./call-detail.js";
import type { DataNow, EventRun, LogRow, PreviewCommand, PreviewLoad, PreviewStatus, TraceRow } from "./session.js";
import { PreviewSession } from "./session.js";
import { TestRecorder, type RawStep, type Recording } from "../apptest/recorder.js";
import type { KeyEventSource } from "@gembarq/runtime-core";

/**
 * Messages between Studio and the page of the running app (RFC-001 §8.5): a window of its own
 * (A-71, `play-window.ts`) or an iframe in Studio. The app runs in its own
 * document so its key listeners, timers and styles never touch the IDE; the only channel is
 * `postMessage` or a broadcast channel, checked against the expected window on both sides.
 */
export type ToFrame =
  | { readonly gembarqPreview: 1; readonly type: "load"; readonly load: PreviewLoad }
  /** An edit: the running session takes the new app on the same screen (A-41). */
  | { readonly gembarqPreview: 1; readonly type: "apply"; readonly load: PreviewLoad }
  | { readonly gembarqPreview: 1; readonly type: "command"; readonly id: number; readonly cmd: PreviewCommand }
  /** The test server's answer to a `live` message (A-52). */
  | { readonly gembarqPreview: 1; readonly type: "live_answer"; readonly id: number; readonly response: HttpResponse }
  /** Bytes of a file of the app, or `null` if there is none (A-56). */
  | { readonly gembarqPreview: 1; readonly type: "asset_answer"; readonly id: number; readonly bytes: Uint8Array | null }
  /** While a test is recorded (A-66): adds a check, takes a step out, or ends the recording. */
  | { readonly gembarqPreview: 1; readonly type: "record"; readonly op: RecordOp }
  | { readonly gembarqPreview: 1; readonly type: "stop" };

/** A change to the recording that comes from Studio. */
export type RecordOp = { readonly add: RawStep } | { readonly remove: number } | "end";

export type FromFrame =
  | { readonly gembarqPreview: 1; readonly type: "ready" }
  | { readonly gembarqPreview: 1; readonly type: "started"; readonly configErrors: readonly string[] }
  | { readonly gembarqPreview: 1; readonly type: "trace"; readonly rows: readonly TraceRow[] }
  | { readonly gembarqPreview: 1; readonly type: "log"; readonly rows: readonly LogRow[] }
  /** What calls sent and got back (A-50); before the log lines that name them. */
  | { readonly gembarqPreview: 1; readonly type: "calls"; readonly calls: readonly CallDetail[] }
  /** The made-up data as the app has changed it (A-73), when it changed. */
  | { readonly gembarqPreview: 1; readonly type: "data"; readonly data: DataNow }
  /** What the last run of each event did (A-50): the whole list, when it changed. */
  | { readonly gembarqPreview: 1; readonly type: "runs"; readonly runs: readonly EventRun[] }
  | { readonly gembarqPreview: 1; readonly type: "status"; readonly status: PreviewStatus }
  /** The steps recorded so far, when they or the screen changed (A-66). */
  | { readonly gembarqPreview: 1; readonly type: "recording"; readonly recording: Recording }
  | { readonly gembarqPreview: 1; readonly type: "result"; readonly id: number; readonly error: string | null }
  /** Live mode (A-52): asks Studio to send a call to the test server, or to stop one. */
  | { readonly gembarqPreview: 1; readonly type: "live"; readonly id: number; readonly spec: HttpRequestSpec }
  | { readonly gembarqPreview: 1; readonly type: "live_cancel"; readonly id: number }
  /** Asks Studio for a file from the app's `assets` folder (A-56). */
  | { readonly gembarqPreview: 1; readonly type: "asset"; readonly id: number; readonly path: string }
  /** The app's window has this size now, in the app's own pixels (A-71). */
  | { readonly gembarqPreview: 1; readonly type: "size"; readonly width: number; readonly height: number }
  /** F11 in the app's window: it may not change itself, so Studio does (A-80). */
  | { readonly gembarqPreview: 1; readonly type: "fullscreen" }
  | { readonly gembarqPreview: 1; readonly type: "fault"; readonly message: string };

/** The page of the preview does not know the language of Studio, so the words of its badge go along. */
function badged(load: PreviewLoad): PreviewLoad {
  return { ...load, badge: { mock: tr("PREVIEW · MOCK API"), live: tr("PREVIEW · TEST SERVER") }, pausedWords: { title: tr("Paused"), resume: tr("Go on") } };
}

type Msg<T> = T extends { type: infer K } ? Omit<Extract<T, { type: K }>, "gembarqPreview"> : never;

function isMsg(data: unknown): data is { gembarqPreview: 1; type: string } {
  return typeof data === "object" && data !== null && (data as { gembarqPreview?: unknown }).gembarqPreview === 1;
}

/** The window side of the channel (a real window, or a fake in tests). */
export interface FrameWindow {
  addEventListener(type: "message", fn: (ev: MessageEvent) => void): void;
  removeEventListener(type: "message", fn: (ev: MessageEvent) => void): void;
}

export interface PostTarget {
  postMessage(message: unknown, targetOrigin: string): void;
}

/**
 * Runs inside the preview iframe: waits for `load`, boots a {@link PreviewSession}, renders it
 * with `mount`, and streams trace rows and status back to Studio.
 */
export function servePreview(opts: {
  readonly self: FrameWindow;
  readonly parent: PostTarget;
  /** Renders the session; returns the function that unmounts it. */
  readonly mount: (session: PreviewSession) => () => void;
  readonly keySource?: () => KeyEventSource;
  /** Size of the page and its changes, when it is a window of its own (A-71). */
  readonly size?: { readonly now: () => { readonly width: number; readonly height: number }; readonly onChange: (fn: () => void) => () => void };
  /** Calls back when somebody asks for the whole screen, or for the window again (A-80). */
  readonly onFullscreenKey?: (fn: () => void) => () => void;
}): () => void {
  const { self, parent, mount } = opts;
  let session: PreviewSession | null = null;
  let unmount: (() => void) | null = null;
  let pending: TraceRow[] = [];
  let pendingLog: LogRow[] = [];
  let pendingCalls: CallDetail[] = [];
  let sentRuns = 0;
  let sentData = 0;
  let recorder: TestRecorder | null = null;
  let sentRecording = "";
  let timer: ReturnType<typeof setTimeout> | null = null;
  const post = (m: Msg<FromFrame>) => parent.postMessage({ gembarqPreview: 1, ...m }, "*");

  // --- Live mode (A-52): this page has no network, so Studio sends the call ---
  let nextLive = 1;
  const liveWaiting = new Map<number, (r: HttpResponse) => void>();
  const sendLive = (spec: HttpRequestSpec, signal: AbortSignal): Promise<HttpResponse> =>
    new Promise((resolve) => {
      const id = nextLive++;
      const done = (r: HttpResponse): void => {
        liveWaiting.delete(id);
        signal.removeEventListener("abort", onAbort);
        resolve(r);
      };
      const onAbort = (): void => {
        post({ type: "live_cancel", id });
        done({ ok: false, error: { tag: "Network", message: "aborted" } });
      };
      if (signal.aborted) return resolve({ ok: false, error: { tag: "Network", message: "aborted" } });
      signal.addEventListener("abort", onAbort, { once: true });
      liveWaiting.set(id, done);
      post({ type: "live", id, spec });
    });

  // --- Files of the app (A-56): this page cannot read them, so Studio does ---
  let nextAsset = 1;
  const assetWaiting = new Map<number, (bytes: Uint8Array | null) => void>();
  const asset = (path: string): Promise<Uint8Array | null> =>
    new Promise((resolve) => {
      const id = nextAsset++;
      assetWaiting.set(id, resolve);
      post({ type: "asset", id, path });
    });

  const flush = () => {
    timer = null;
    if (!session) return;
    if (pending.length > 0) post({ type: "trace", rows: pending });
    if (pendingCalls.length > 0) post({ type: "calls", calls: pendingCalls });
    pendingCalls = [];
    const { version, runs } = session.eventRuns();
    if (version !== sentRuns) post({ type: "runs", runs });
    sentRuns = version;
    const now = session.dataNow();
    if (now.version !== sentData) post({ type: "data", data: now.data() });
    sentData = now.version;
    if (pendingLog.length > 0) post({ type: "log", rows: pendingLog });
    pending = [];
    pendingLog = [];
    post({ type: "status", status: session.status() });
    if (recorder) {
      const recording = recorder.state();
      const text = JSON.stringify(recording);
      if (text !== sentRecording) post({ type: "recording", recording: JSON.parse(text) as Recording });
      sentRecording = text;
    }
  };
  const schedule = () => {
    timer ??= setTimeout(flush, 16);
  };

  const stop = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    pending = [];
    pendingLog = [];
    pendingCalls = [];
    sentRuns = 0;
    sentData = 0;
    recorder?.dispose();
    recorder = null;
    sentRecording = "";
    unmount?.();
    unmount = null;
    session?.dispose();
    session = null;
  };

  const onMessage = (ev: MessageEvent) => {
    if (ev.source !== (parent as unknown) || !isMsg(ev.data)) return;
    const m = ev.data as ToFrame;
    try {
      if (m.type === "apply" && session) {
        const s = session;
        unmount?.();
        unmount = null;
        s.apply(m.load);
        unmount = mount(s);
        post({ type: "started", configErrors: s.configErrors });
        schedule();
      } else if (m.type === "load" || m.type === "apply") {
        stop();
        const s = new PreviewSession(m.load, { sendLive, asset, ...(opts.keySource ? { keySource: opts.keySource() } : {}) });
        session = s;
        s.onTrace((r) => {
          pending.push(r);
          schedule();
        });
        s.onLog((r) => {
          pendingLog.push(r);
          schedule();
        });
        s.onCall((c) => {
          pendingCalls.push(c);
          schedule();
        });
        s.onChange(schedule);
        if (m.load.record) recorder = new TestRecorder(s, schedule);
        // Start first: the renderer reads the entered station when it mounts.
        s.start();
        unmount = mount(s);
        post({ type: "started", configErrors: s.configErrors });
        schedule();
      } else if (m.type === "command") {
        const error = session ? session.run(m.cmd) : said("The preview is not running.");
        post({ type: "result", id: m.id, error });
        schedule();
      } else if (m.type === "record") {
        if (m.op === "end") {
          recorder?.dispose();
          recorder = null;
        } else if ("add" in m.op) recorder?.add(m.op.add);
        else recorder?.remove(m.op.remove);
      } else if (m.type === "live_answer") {
        liveWaiting.get(m.id)?.(m.response);
      } else if (m.type === "asset_answer") {
        assetWaiting.get(m.id)?.(m.bytes);
        assetWaiting.delete(m.id);
      } else if (m.type === "stop") {
        stop();
      }
    } catch (e) {
      post({ type: "fault", message: e instanceof Error ? e.message : String(e) });
    }
  };
  self.addEventListener("message", onMessage);
  post({ type: "ready" });
  const sendSize = (): void => {
    if (opts.size) post({ type: "size", ...opts.size.now() });
  };
  sendSize();
  const unsize = opts.size?.onChange(sendSize);
  const unkey = opts.onFullscreenKey?.(() => post({ type: "fullscreen" }));
  return () => {
    unkey?.();
    unsize?.();
    self.removeEventListener("message", onMessage);
    stop();
  };
}

/** Studio's side of the channel. */
export class PreviewClient {
  private nextId = 1;
  private readonly waiting = new Map<number, (error: string | null) => void>();
  private readonly onMessage: (ev: MessageEvent) => void;
  private ready = false;
  private queued: ToFrame[] = [];
  private lastLoad: ToFrame | null = null;
  private readonly liveCalls = new Map<number, AbortController>();

  constructor(
    private readonly self: FrameWindow,
    /** The iframe's window (looked up on every send: it changes when the frame reloads). */
    private readonly frame: () => PostTarget | null,
    private readonly handlers: {
      readonly onReady?: () => void;
      readonly onStarted?: (configErrors: readonly string[]) => void;
      readonly onTrace?: (rows: readonly TraceRow[]) => void;
      readonly onLog?: (rows: readonly LogRow[]) => void;
      readonly onCalls?: (calls: readonly CallDetail[]) => void;
      readonly onRuns?: (runs: readonly EventRun[]) => void;
      /** The app changed its made-up data (A-73). */
      readonly onData?: (data: DataNow) => void;
      readonly onStatus?: (s: PreviewStatus) => void;
      /** The steps of the test being recorded changed (A-66). */
      readonly onRecording?: (r: Recording) => void;
      /** Sends a call to the test server (A-52). Without it every live call is refused. */
      readonly onLive?: (spec: HttpRequestSpec, signal: AbortSignal) => Promise<HttpResponse>;
      /** Reads a file from the app's `assets` folder (A-56). */
      readonly onAsset?: (path: string) => Promise<Uint8Array | null>;
      readonly onSize?: (size: { readonly width: number; readonly height: number }) => void;
      readonly onFullscreen?: () => void;
      readonly onFault?: (message: string) => void;
    },
  ) {
    this.onMessage = (ev) => {
      const f = this.frame();
      if (!f || ev.source !== (f as unknown) || !isMsg(ev.data)) return;
      const m = ev.data as FromFrame;
      switch (m.type) {
        case "ready": {
          // First load, or the frame reloaded (dev server, crash): replay the last `load`.
          const queued = this.queued.splice(0);
          if (this.ready || !queued.some((q) => q.type === "load" || q.type === "apply")) {
            if (this.lastLoad) queued.unshift(this.lastLoad);
          }
          this.ready = true;
          for (const q of queued) f.postMessage(q, "*");
          this.handlers.onReady?.();
          break;
        }
        case "started":
          this.handlers.onStarted?.(m.configErrors);
          break;
        case "trace":
          this.handlers.onTrace?.(m.rows);
          break;
        case "log":
          this.handlers.onLog?.(m.rows);
          break;
        case "calls":
          this.handlers.onCalls?.(m.calls);
          break;
        case "runs":
          this.handlers.onRuns?.(m.runs);
          break;
        case "data":
          this.handlers.onData?.(m.data);
          break;
        case "recording":
          this.handlers.onRecording?.(m.recording);
          break;
        case "status":
          this.handlers.onStatus?.(m.status);
          break;
        case "result":
          this.waiting.get(m.id)?.(m.error);
          this.waiting.delete(m.id);
          break;
        case "live":
          void this.answerLive(m.id, m.spec);
          break;
        case "live_cancel":
          this.liveCalls.get(m.id)?.abort();
          break;
        case "asset":
          void this.answerAsset(m.id, m.path);
          break;
        case "size":
          this.handlers.onSize?.({ width: m.width, height: m.height });
          break;
        case "fullscreen":
          this.handlers.onFullscreen?.();
          break;
        case "fault":
          this.handlers.onFault?.(m.message);
          break;
      }
    };
    self.addEventListener("message", this.onMessage);
  }

  private async answerLive(id: number, spec: HttpRequestSpec): Promise<void> {
    const ctl = new AbortController();
    this.liveCalls.set(id, ctl);
    let response: HttpResponse;
    try {
      response = this.handlers.onLive
        ? await this.handlers.onLive(spec, ctl.signal)
        : { ok: false, error: { tag: "Denied", message: tr("Live mode is not available here.") } };
    } catch (e) {
      response = { ok: false, error: { tag: "Network", message: e instanceof Error ? e.message : String(e) } };
    }
    // A stopped call may share its id with one of the next app: only the latest answers.
    if (this.liveCalls.get(id) !== ctl) return;
    this.liveCalls.delete(id);
    if (!ctl.signal.aborted) this.frame()?.postMessage({ gembarqPreview: 1, type: "live_answer", id, response } satisfies ToFrame, "*");
  }

  private async answerAsset(id: number, path: string): Promise<void> {
    const bytes = await (this.handlers.onAsset?.(path) ?? Promise.resolve(null)).catch(() => null);
    this.frame()?.postMessage({ gembarqPreview: 1, type: "asset_answer", id, bytes } satisfies ToFrame, "*");
  }

  private stopLive(): void {
    for (const c of this.liveCalls.values()) c.abort();
    this.liveCalls.clear();
  }

  private failWaiting(): void {
    for (const w of this.waiting.values()) w(tr("The preview restarted."));
    this.waiting.clear();
  }

  private send(m: ToFrame): void {
    const f = this.frame();
    if (this.ready && f) f.postMessage(m, "*");
    else this.queued.push(m);
  }

  load(load: PreviewLoad): void {
    this.queued = this.queued.filter((q) => q.type !== "load" && q.type !== "apply");
    this.failWaiting();
    this.stopLive();
    const m: ToFrame = { gembarqPreview: 1, type: "load", load: badged(load) };
    this.lastLoad = m;
    this.send(m);
  }

  /** Applies an edit to the running app, keeping its screen and values (A-41). */
  apply(load: PreviewLoad): void {
    this.queued = this.queued.filter((q) => q.type !== "load" && q.type !== "apply");
    // A frame that reloads boots the new app from the start.
    const next = badged(load);
    this.lastLoad = { gembarqPreview: 1, type: "load", load: next };
    this.send({ gembarqPreview: 1, type: "apply", load: next });
  }

  stop(): void {
    this.lastLoad = null;
    this.stopLive();
    this.queued = this.queued.filter((q) => q.type !== "load" && q.type !== "apply");
    this.send({ gembarqPreview: 1, type: "stop" });
  }

  /** Changes or ends the recording of a test (A-66), started with `load({ …, record: true })`. */
  record(op: RecordOp): void {
    this.send({ gembarqPreview: 1, type: "record", op });
  }

  /** Runs a simulator command; resolves to why nothing happened, or `null`. */
  run(cmd: PreviewCommand): Promise<string | null> {
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.waiting.set(id, resolve);
      this.send({ gembarqPreview: 1, type: "command", id, cmd });
    });
  }

  dispose(): void {
    this.self.removeEventListener("message", this.onMessage);
    this.failWaiting();
    this.stopLive();
    this.queued = [];
    this.lastLoad = null;
  }
}
