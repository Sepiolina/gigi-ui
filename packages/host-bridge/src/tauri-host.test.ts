// @vitest-environment happy-dom
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { oldCodePage } from "./code-page.js";
import { TauriHost, type OsDropEvent, type PkgUpdate } from "./tauri-host.js";
import type { HttpRequestSpec, SseEvent, WatchEvent } from "./types.js";

interface Call {
  readonly cmd: string;
  readonly args: Record<string, unknown>;
}

interface ChannelLike {
  readonly id: number;
}

const indexes = new Map<number, number>();

/** Delivers `message` on a channel the way Rust does (ordered `{ index, message }`). */
function send(channel: unknown, message: unknown): void {
  const id = (channel as ChannelLike).id;
  const index = indexes.get(id) ?? 0;
  indexes.set(id, index + 1);
  (
    globalThis as unknown as {
      __TAURI_INTERNALS__: { runCallback(id: number, data: unknown): void };
    }
  ).__TAURI_INTERNALS__.runCallback(id, { index, message });
}

function spec(reqId: number): HttpRequestSpec {
  return {
    reqId,
    scopeId: "station:Main#1",
    epoch: 1,
    runId: 1,
    api: "Mes",
    endpoint: "scan",
    method: "POST",
    path: "/scans",
    query: {},
    headers: {},
    body: { kind: "json", value: { serial: "SN-1" } },
    responseKind: "json",
    timeoutMs: 5000,
    idempotent: false,
    auth: { kind: "profile", name: "mes" },
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

it("knows the old code page of a PC by its language (A-60)", () => {
  expect(["th-TH", "ja", "zh-CN", "zh-TW", "en-US", ""].map((l) => oldCodePage(l))).toEqual(["windows-874", "shift_jis", "gbk", "big5", "windows-1252", "windows-1252"]);
});

describe("TauriHost", () => {
  let calls: Call[];
  let handlers: Record<string, (args: Record<string, unknown>) => unknown>;

  beforeEach(() => {
    calls = [];
    handlers = {};
    mockIPC((cmd, args) => {
      const a = (args ?? {}) as Record<string, unknown>;
      calls.push({ cmd, args: a });
      const h = handlers[cmd.replace("plugin:gembarq-host|", "")];
      return h ? h(a) : null;
    });
  });

  afterEach(() => {
    clearMocks();
  });

  it("boots and reports structured boot errors", async () => {
    const host = new TauriHost();
    handlers.boot = () => ({ ir: { ir_version: 1 }, trust: { level: "dev_unsigned", keyIds: [] } });
    const ok = await host.boot();
    expect(ok.ok && ok.info.trust.level).toBe("dev_unsigned");

    handlers.boot = () => {
      throw { stage: "package", message: "no package found", instancerId: "ST07", configPath: "/etc" };
    };
    expect(await host.boot()).toEqual({
      ok: false,
      error: { stage: "package", message: "no package found", instancerId: "ST07", configPath: "/etc" },
    });

    handlers.boot = () => {
      throw "plugin not found";
    };
    expect(await host.boot()).toEqual({
      ok: false,
      error: { stage: "ipc", message: "plugin not found" },
    });
  });

  it("orders scope operations before requests and cancels on abort", async () => {
    const host = new TauriHost();
    let release: (v: unknown) => void = () => undefined;
    handlers.http_request = () =>
      new Promise((resolve) => {
        release = resolve;
      });
    host.scopeOpen("app");
    host.scopeOpen("station:Main#1", "app");
    const ac = new AbortController();
    const pending = host.httpRequest(spec(7), ac.signal);
    await flush();
    expect(calls.map((c) => c.cmd)).toEqual([
      "plugin:gembarq-host|scope_open",
      "plugin:gembarq-host|scope_open",
      "plugin:gembarq-host|http_request",
    ]);
    expect(calls[0]!.args).toEqual({ scopeId: "app", parent: null });
    expect(calls[1]!.args).toEqual({ scopeId: "station:Main#1", parent: "app" });
    expect(host.inflightRequests).toBe(1);

    ac.abort();
    await flush();
    expect(calls.at(-1)).toEqual({ cmd: "plugin:gembarq-host|http_cancel", args: { reqId: 7 } });
    release({ ok: false, error: { tag: "Cancelled" } });
    expect(await pending).toEqual({ ok: false, error: { tag: "Network", message: "cancelled" } });
    expect(host.inflightRequests).toBe(0);

    handlers.http_request = () => ({ ok: true, status: 201, headers: {}, body: { id: 1 } });
    expect(await host.httpRequest(spec(8), new AbortController().signal)).toEqual({
      ok: true,
      status: 201,
      headers: {},
      body: { id: 1 },
    });
    handlers.http_request = () => ({ ok: false, error: { tag: "Denied", message: "not allowed" } });
    expect(await host.httpRequest(spec(9), new AbortController().signal)).toEqual({
      ok: false,
      error: { tag: "Denied", message: "not allowed" },
    });
  });

  it("streams SSE and watch events over channels until closed", async () => {
    const host = new TauriHost();
    const sse: SseEvent[] = [];
    const ac = new AbortController();
    host.sseOpen(
      {
        streamId: 3,
        scopeId: "station:Main#1",
        epoch: 1,
        api: "Mes",
        endpoint: "events",
        path: "/events",
        query: {},
        headers: {},
        auth: { kind: "none" },
      },
      (ev) => sse.push(ev),
      ac.signal,
    );
    await flush();
    const open = calls.find((c) => c.cmd.endsWith("|sse_open"))!;
    send(open.args.onEvent, { kind: "open" });
    send(open.args.onEvent, { kind: "message", data: { n: 1 } });
    ac.abort();
    await flush();
    send(open.args.onEvent, { kind: "message", data: { n: 2 } });
    expect(sse).toEqual([{ kind: "open" }, { kind: "message", data: { n: 1 } }]);
    expect(calls.at(-1)).toEqual({ cmd: "plugin:gembarq-host|sse_close", args: { streamId: 3 } });

    const watch: WatchEvent[] = [];
    const sub = host.watchStart(
      { watchId: 4, scopeId: "app", epoch: 0, watchKey: "drop_dir", stableMs: 500, mode: "auto" },
      (ev) => watch.push(ev),
      new AbortController().signal,
    );
    await flush();
    const start = calls.find((c) => c.cmd.endsWith("|watch_start"))!;
    const file = { id: "f-1", name: "a.csv", size: 3 };
    send(start.args.onEvent, { kind: "file_ready", file });
    sub.stop();
    await flush();
    send(start.args.onEvent, { kind: "file_ready", file });
    expect(watch).toEqual([{ kind: "file_ready", file }]);
    expect(calls.at(-1)).toEqual({ cmd: "plugin:gembarq-host|watch_stop", args: { watchId: 4 } });
  });

  it("runs dialogs, file reads, drops and package updates through the host", async () => {
    const host = new TauriHost();
    const file = { id: "f-9", name: "report.csv", size: 10, mime: "text/csv" };
    handlers.dialog_open = () => [file];
    handlers.dialog_save_as = () => ({ tag: "Saved", name: "out.csv" });
    handlers.file_read_text = () => "a,b";
    handlers.pkg_status = () => ({ name: "demo", version: "1.0.0", sequence: 2 });

    const signal = new AbortController().signal;
    const spec = { scopeId: "app", epoch: 0, filters: [{ name: "CSV", extensions: ["csv"] }], multiple: false };
    expect(await host.dialogOpen(spec, signal)).toEqual([file]);
    expect(calls.at(-1)?.args).toEqual({ spec });
    expect(
      await host.dialogSaveAs(
        { scopeId: "app", epoch: 0, fileId: "f-9", suggestedName: "out.csv", filters: [] },
        signal,
      ),
    ).toEqual({ tag: "Saved", name: "out.csv" });
    expect(await host.fileReadText("f-9", 1024, signal)).toBe("a,b");
    expect(calls.at(-1)?.args).toEqual({ fileId: "f-9", maxBytes: 1024, oldPage: "windows-1252" });

    // Folders (A-60).
    const page = { path: "D:\\Logs", chosen: false, canChoose: true, total: 1, files: [file] };
    handlers.folder_list = () => page;
    handlers.folder_choose = () => true;
    handlers.folder_save = () => ({ name: "2026/report.csv", waiting: 1 });
    handlers.folder_make = () => "2026/OK";
    handlers.folder_check = () => ({ reachable: false, waiting: 1, problem: "the folder does not answer" });
    const list = { scopeId: "app", epoch: 0, folder: "logs", subfolders: false, limit: 200 };
    expect(await host.folderList(list, signal)).toEqual(page);
    expect(calls.at(-1)?.args).toEqual({ spec: list });
    expect(await host.folderChoose("logs", signal)).toBe(true);
    await host.folderDefault("logs", signal);
    expect(calls.at(-1)).toEqual({ cmd: "plugin:gembarq-host|folder_default", args: { folder: "logs" } });
    const save = { folder: "archive", fileId: "f-9", name: "report.csv", into: "2026", keep: true };
    expect(await host.folderSave(save, signal)).toEqual({ name: "2026/report.csv", waiting: 1 });
    expect(calls.at(-1)?.args).toEqual({ spec: save });
    expect(await host.folderMake("archive", "2026/OK", signal)).toBe("2026/OK");
    expect(calls.at(-1)?.args).toEqual({ folder: "archive", name: "2026/OK" });
    expect(await host.folderCheck("archive", signal)).toMatchObject({ reachable: false, waiting: 1 });
    handlers.folder_save = () => Promise.reject("the folder is read-only");
    await expect(host.folderSave(save, signal)).rejects.toThrow("the folder is read-only");

    // Documents (A-56).
    handlers.document_open = () => ({ id: "asset:wi/a.pdf", name: "a.pdf", size: 3 });
    handlers.document_read = () => new Uint8Array([1, 2]).buffer;
    const doc = await host.documentOpen({ kind: "asset", path: "wi/a.pdf" }, signal);
    expect(await host.documentRead(doc.id, 1, 2, signal)).toEqual(new Uint8Array([1, 2]));
    expect(calls.at(-1)).toEqual({ cmd: "plugin:gembarq-host|document_read", args: { id: "asset:wi/a.pdf", offset: 1, length: 2 } });

    const drops: OsDropEvent[] = [];
    await host.onOsDrop((d) => drops.push(d));
    const sub = calls.find((c) => c.cmd.endsWith("|drop_subscribe"))!;
    send(sub.args.onDrop, { x: 200, y: 100, files: [file] });
    expect(drops).toEqual([{ x: 200, y: 100, files: [file] }]);

    const updates: PkgUpdate[] = [];
    expect((await host.pkgStatus((u) => updates.push(u))).sequence).toBe(2);
    const st = calls.find((c) => c.cmd.endsWith("|pkg_status"))!;
    send(st.args.onUpdate, { kind: "update_available", version: "1.1.0", sequence: 3 });
    expect(updates).toEqual([{ kind: "update_available", version: "1.1.0", sequence: 3 }]);
    await host.pkgApply();
    expect(calls.at(-1)?.cmd).toBe("plugin:gembarq-host|pkg_apply");

    host.audioPlay("pass");
    host.log("info", { msg: "hi" });
    await flush();
    expect(calls.slice(-2)).toEqual([
      { cmd: "plugin:gembarq-host|audio_play", args: { cue: "pass" } },
      { cmd: "plugin:gembarq-host|log", args: { level: "info", fields: { msg: "hi" } } },
    ]);
  });
});
