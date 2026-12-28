/**
 * File access for the Studio shell (RFC-001 §8.1, D-01). The desktop shell implements it over
 * the `studio-tauri` commands; browser dev mode uses the File System Access API (or a file
 * input and a download); tests and Playwright use {@link MemoryStudioHost}.
 */

import type { OpenPlayWindow } from "./preview/play-window.js";
import { tr } from "./i18n/index.js";
import type { HttpRequestSpec, HttpResponse } from "@gembarq/host-bridge";
import { chatBody, replyText, type ChatMessage } from "./model/helper.js";

/** A file opened in Studio. `hash` identifies the bytes on disk the text came from. */
export interface StudioFile {
  /** Absolute path (desktop), handle name (browser) or key (memory). */
  readonly path: string;
  /** File name for the title bar. */
  readonly name: string;
  readonly text: string;
  /** Content hash of the file on disk (BLAKE3 hex on desktop), or `undefined` if unknown. */
  readonly hash?: string | undefined;
}

/** Result of {@link StudioHost.save}. */
export type SaveResult =
  | { readonly ok: true; readonly hash?: string | undefined }
  /** The file changed on disk since `expectedHash`; nothing was written. */
  | { readonly ok: false; readonly conflict: true; readonly diskText: string; readonly diskHash?: string | undefined }
  | { readonly ok: false; readonly conflict?: false; readonly message: string };

/** A change to the open file made outside Studio (editor, `git pull`). */
export interface ExternalChange {
  readonly text: string;
  readonly hash?: string | undefined;
}

/** Where Publish writes the package (RFC-001 §8.5, §11.6 `PackageSource`). */
export type PublishTarget =
  /** A folder of the author's choice (hand the file over, USB stick, CI artifact). */
  | { readonly kind: "folder"; readonly dir: string }
  /**
   * The LAN share PCs poll (`LanFolder`): written atomically, and the sequence must be
   * higher than every package of the same name already there.
   */
  | { readonly kind: "lan"; readonly dir: string };

/** A dev signing key in the user's key folder (`gembarq-c keygen`). */
export interface SigningKey {
  /** File name without extension (`dev`, `line7`). */
  readonly name: string;
  /** `namespace:16-hex` key id, as written in `trusted_keys.toml`. */
  readonly keyId: string;
}

/** A key and what a PC needs to trust it (A-34). */
export interface KeyTrust extends SigningKey {
  /** The secret key file. It stays on this computer and is never committed. */
  readonly keyFile: string;
  /** `<name>.trusted_keys.toml` next to it: the public half, safe to copy to PCs. */
  readonly publicFile: string;
  /** `trusted_keys.toml` text listing only this key. */
  readonly trustedKeysToml: string;
}

/** What {@link StudioHost.saveTrustFile} wrote. */
export interface TrustFileWrite {
  readonly path: string;
  /** `false` when the file already listed the key. */
  readonly added: boolean;
  /** Keys in the file now. */
  readonly keys: number;
}

/** A file in the app's `assets` folder (A-56). */
export interface AssetFile {
  /** Path in the folder, with forward slashes (`wi/a100.pdf`). */
  readonly path: string;
  /** Size in bytes. */
  readonly size: number;
}

/** Build + pack + sign. */
export interface PublishRequest {
  /** Where the app is saved, so its `assets` folder goes along (A-56); empty if it is not. */
  readonly sourcePath?: string;
  /** Current source text and its file name (`line7.gembarq`). */
  readonly source: string;
  readonly sourceName: string;
  /** Package name (`[a-z0-9][a-z0-9._-]*`). */
  readonly name: string;
  readonly target: PublishTarget;
  /** Anti-rollback sequence; `null` = one more than the highest found in the target folder. */
  readonly sequence: number | null;
  /** Key to sign with (`SigningKey.name`); `null` = unsigned (accepted only by dev PCs). */
  readonly key: string | null;
  /** Include `source/<file>` in the payload (D-16). */
  readonly includeSource: boolean;
}

export type PublishResult =
  | {
      readonly ok: true;
      /** Full path of the written `.gembarq.pkg`. */
      readonly path: string;
      readonly sequence: number;
      readonly version: string;
      /** `blake3:…` payload digest. */
      readonly digest: string;
      readonly keyId: string | null;
      readonly warnings: number;
    }
  | { readonly ok: false; readonly message: string };

/** A new project folder (A-33): `files` go into `<parent>/<folder>/`. */
export interface CreateProjectRequest {
  /** Folder name (`line-7-packing`): letters, digits, `-`, `_`, `.`; no path. */
  readonly folder: string;
  /** Files to write; names without folders. */
  readonly files: readonly { readonly name: string; readonly text: string }[];
  /** The source file to open afterwards (one of `files`). */
  readonly main: string;
}

/** A generated docs page (A-35): a name in `docs/` and its Markdown. */
export interface DocFile {
  readonly name: string;
  readonly text: string;
}

/** How a test server gets its key (A-52). */
export type TestSignIn = { readonly kind: "none" } | { readonly kind: "header"; readonly name: string } | { readonly kind: "bearer" } | { readonly kind: "basic"; readonly user: string };

/** A test server of one connection (A-52). The key itself never comes back to the page. */
export interface TestServer {
  /** Connection name in the app. */
  readonly api: string;
  readonly address: string;
  readonly signIn: TestSignIn;
  readonly hasKey: boolean;
}

/** What the test server form saves. */
export interface TestServerInput {
  readonly api: string;
  readonly address: string;
  readonly signIn: TestSignIn;
  /** A new key; left out keeps the saved one, unless the address names another server. */
  readonly key?: string;
  /** The author confirmed that real work does not run on this server. */
  readonly isTest: boolean;
}

/** A newer Studio (A-77). */
export interface UpdateOffer {
  /** `1.1.0`. */
  readonly version: string;
  /** What is new, as written on GitHub (Markdown). It is shown as plain text. */
  readonly notes: string;
  /** When it came out (RFC 3339). */
  readonly published: string | null;
  /** Bytes to fetch; `null` when Studio cannot install it by itself. */
  readonly size: number | null;
}

/** Why an update did not work, as the host rejects with it (A-77). */
export type UpdateFailure =
  | { readonly kind: "offline" | "busy" | "damaged" | "stopped" | "nothing" }
  | { readonly kind: "answer" | "disk" | "install"; readonly detail: string };

/** Updates of Studio itself (A-77). All of them reject with an {@link UpdateFailure}. */
export interface StudioUpdates {
  /** The latest release if it is newer than this Studio. */
  check(): Promise<UpdateOffer | null>;
  /** Fetches and checks the installer of the release that was found; `onProgress` gets the bytes so far. */
  fetch(onProgress: (bytes: number) => void): Promise<void>;
  /** Stops {@link fetch}, which then rejects with `stopped`. */
  stop(): void;
  /** Installs it and starts Studio again. Ask about unsaved changes first. */
  install(): Promise<void>;
  /** Shows the release in the browser. */
  openPage(): Promise<void>;
}

/** See {@link StudioHost.studioSize}. */
export interface StudioSize {
  readonly wanted: number;
  readonly drawn: number;
}

/** Host services used by the Studio shell. */
export interface StudioHost {
  readonly kind: "tauri" | "browser" | "memory";
  /** Updates of Studio itself (A-77); only the desktop app has them. */
  readonly updates?: StudioUpdates | undefined;
  /**
   * How large Studio itself is drawn, in percent (A-79): sets it to `percent` when one is given.
   * `drawn` is less than `wanted` while the window is too small for it. Only the desktop app has
   * this; a browser has its own zoom.
   */
  studioSize?(percent?: number): Promise<StudioSize>;
  /** A file to open at start (command line argument, `?file=` in dev mode), if any. */
  initialFile(): Promise<StudioFile | null>;
  /** Shows an Open dialog. `null` if cancelled. */
  openDialog(): Promise<StudioFile | null>;
  /**
   * Opens a file by path (Recent files). Throws if it is gone. Hosts that cannot reopen a file
   * without a dialog leave this out; Studio then shows no recent files.
   */
  openPath?(path: string): Promise<StudioFile>;
  /**
   * Asks where to put a new project, creates `<parent>/<folder>/` with the files and returns
   * the main file. `null` if cancelled. Throws if the folder exists and is not empty.
   */
  createProject?(req: CreateProjectRequest): Promise<StudioFile | null>;
  /**
   * Writes `text` to `path`. If `expectedHash` is given and the file on disk no longer has it,
   * nothing is written and the result is a conflict.
   */
  save(path: string, text: string, expectedHash?: string): Promise<SaveResult>;
  /** Shows a Save As dialog and writes the file. `null` if cancelled. */
  saveAs(text: string, suggestedName: string): Promise<StudioFile | null>;
  /**
   * Watches `path` for changes made outside Studio. Writes made through {@link save} are not
   * reported. Returns the function that stops watching.
   */
  watch(path: string, onChange: (change: ExternalChange) => void): () => void;
  /**
   * Reads a file next to `sourcePath` (the app's `<app>.mocks.json`). `null` if it does not
   * exist. Hosts without folder access leave this out; Studio then keeps scenarios in memory.
   */
  readCompanion?(sourcePath: string, fileName: string): Promise<string | null>;
  /** Writes a file next to `sourcePath`. */
  writeCompanion?(sourcePath: string, fileName: string, text: string): Promise<SaveResult>;
  /**
   * PDFs and pictures in the `assets` folder next to `sourcePath` (A-56); empty if there is no
   * folder yet, `null` where the host cannot reach it.
   */
  listAssets?(sourcePath: string): Promise<AssetFile[] | null>;
  /** Bytes of one of them, or `null` if it is not there. */
  readAsset?(sourcePath: string, path: string): Promise<Uint8Array | null>;
  /** Adds a file to that folder. Rejects when there is one with that path already. */
  addAsset?(sourcePath: string, path: string, bytes: Uint8Array): Promise<void>;
  /** Dev signing keys found in the user's key folder. Hosts that cannot publish leave it out. */
  signingKeys?(): Promise<SigningKey[]>;
  /** The user's key folder, or `null` if there is none (A-34). */
  keyFolder?(): Promise<string | null>;
  /** Creates a dev signing key `name` in the key folder; rejects a taken or invalid name (A-34). */
  createSigningKey?(name: string): Promise<KeyTrust>;
  /** Key `name`'s id and public half (A-34). */
  keyTrust?(name: string): Promise<KeyTrust>;
  /**
   * Asks for a folder and adds key `name` to the `trusted_keys.toml` there, keeping the keys it
   * already lists (A-34). `null` if cancelled.
   */
  saveTrustFile?(name: string): Promise<TrustFileWrite | null>;
  /** Folder picker for Publish. `null` if cancelled. */
  pickFolder?(): Promise<string | null>;
  /**
   * Saves an exported diagram or page through a Save dialog (A-35). Resolves to where it went,
   * or `null` if cancelled.
   */
  exportFile?(suggestedName: string, data: string | Uint8Array): Promise<string | null>;
  /**
   * Writes generated docs into `docs/` next to the source (A-35), replacing generated pages and
   * removing ones no longer produced; hand-written files stay. Resolves to the folder.
   */
  writeDocs?(sourcePath: string, files: readonly DocFile[]): Promise<string>;
  /** Build + pack + sign → folder or LAN share. */
  publish?(req: PublishRequest): Promise<PublishResult>;
  /**
   * Sends one chat request to a model server on this machine (A-36 helper) and resolves to the
   * reply text. Hosts refuse servers that are not on this computer.
   */
  chat?(req: ChatRequest): Promise<string>;
  /**
   * Test servers of the app at `sourcePath` (A-52). They are kept in the user's own folder on
   * this computer, never in the app or next to it. Hosts without Live mode leave these out.
   */
  testServers?(sourcePath: string): Promise<TestServer[]>;
  /** Saves one; rejects with a plain sentence. */
  setTestServer?(sourcePath: string, server: TestServerInput): Promise<TestServer>;
  /** Forgets one and its key. */
  removeTestServer?(sourcePath: string, api: string): Promise<void>;
  /**
   * Sends one request to the connection's test server. The host decides the address and the key;
   * `spec` only names the connection and a path. Requests that can change data need `changes`.
   */
  liveRequest?(sourcePath: string, spec: HttpRequestSpec, changes: boolean, signal: AbortSignal): Promise<HttpResponse>;
  /** Opens the window an app plays in (A-71). Hosts in a browser leave it out: the browser opens it. */
  openPlayWindow?: OpenPlayWindow;
}

/** One request to an OpenAI-compatible chat server (A-36). */
export interface ChatRequest {
  /** Base URL such as `http://localhost:11434/v1`; `/chat/completions` is added. */
  readonly url: string;
  readonly model: string;
  readonly messages: readonly ChatMessage[];
}

/** `true` for an http(s) URL whose host is this computer: the helper never sends code elsewhere. */
export function isLoopbackUrl(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") return false;
  const h = u.hostname.toLowerCase();
  return h === "localhost" || h === "[::1]" || h === "::1" || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(h);
}

/** The `/chat/completions` address for a base URL (a trailing slash is fine). */
export function chatEndpoint(url: string): string {
  return url.replace(/\/+$/, "") + "/chat/completions";
}

/** Refuses a server that is not on this computer, in words the author can act on. */
export function assertLoopback(url: string): void {
  if (!isLoopbackUrl(url)) {
    throw new Error(tr("The helper only talks to a model server on this computer (localhost or 127.0.0.1)."));
  }
}

/** Folder part of a path (`/a/b/c.gembarq` → `/a/b`, `c.gembarq` → ``). */
export function dirOf(path: string): string {
  const i = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  return i < 0 ? "" : path.slice(0, i);
}

/** Package name derived from a file name (`Line 7.gembarq` → `line-7`). */
export function packageNameFor(fileName: string): string {
  const stem = fileName.replace(/\.gembarq$/i, "").toLowerCase();
  const name = stem.replace(/[^a-z0-9._-]+/g, "-").replace(/^[^a-z0-9]+/, "");
  return name || "app";
}

/** Simple non-cryptographic content hash for hosts without a native one (FNV-1a, hex). */
export function textHash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${text.length.toString(16)}-${h.toString(16).padStart(8, "0")}`;
}

/** In-memory files, for tests and the Playwright web-mode suite. */
export class MemoryStudioHost implements StudioHost {
  readonly kind = "memory" as const;
  readonly files = new Map<string, string>();
  private readonly watchers = new Map<string, Set<(c: ExternalChange) => void>>();
  /** Answer of the next Open / Save As dialog (`null` = cancel). */
  nextDialogPath: string | null = null;
  /** Scripted helper replies, taken in order (A-36); an empty queue makes `chat` fail. */
  readonly chatReplies: string[] = [];
  /** Every helper request made, for tests. */
  readonly chatRequests: ChatRequest[] = [];
  /** Pretend updates (A-77), for tests and demos. */
  updates?: StudioUpdates;
  /** A pretend size of Studio (A-79), for tests and demos. */
  studioSize?: (percent?: number) => Promise<StudioSize>;

  constructor(
    files: Readonly<Record<string, string>> = {},
    private readonly initial: string | null = null,
  ) {
    for (const [k, v] of Object.entries(files)) this.files.set(k, v);
  }

  private file(path: string): StudioFile {
    const text = this.files.get(path);
    if (text === undefined) throw new Error(tr("There is no file {1}.", path));
    return { path, name: path.split(/[\\/]/).pop() ?? path, text, hash: textHash(text) };
  }

  async initialFile(): Promise<StudioFile | null> {
    return this.initial === null ? null : this.file(this.initial);
  }

  async chat(req: ChatRequest): Promise<string> {
    assertLoopback(req.url);
    this.chatRequests.push(req);
    const next = this.chatReplies.shift();
    if (next === undefined) throw new Error(tr("No model server is answering at {1}.", req.url));
    return next;
  }

  private readonly tests = new Map<string, TestServer>();
  /** Answers of the pretend test servers by `Api.request` (A-52); others do not connect. */
  liveAnswers: Record<string, HttpResponse> = {};
  /** Every request a pretend test server got. */
  readonly liveRequests: HttpRequestSpec[] = [];

  async testServers(sourcePath: string): Promise<TestServer[]> {
    return [...this.tests].filter(([k]) => k.startsWith(`${sourcePath}\n`)).map(([, v]) => v);
  }

  async setTestServer(sourcePath: string, s: TestServerInput): Promise<TestServer> {
    if (!s.isTest) throw new Error(tr("Confirm that this is a test server."));
    const id = `${sourcePath}\n${s.api}`;
    const old = this.tests.get(id);
    const kept = old?.hasKey === true && new URL(old.address).origin === new URL(s.address).origin;
    if (s.signIn.kind !== "none" && !s.key && !kept) throw new Error(tr("Type the key for this server."));
    const made = { api: s.api, address: s.address.replace(/\/+$/, ""), signIn: s.signIn, hasKey: s.signIn.kind !== "none" };
    this.tests.set(id, made);
    return made;
  }

  async removeTestServer(sourcePath: string, api: string): Promise<void> {
    this.tests.delete(`${sourcePath}\n${api}`);
  }

  async liveRequest(sourcePath: string, spec: HttpRequestSpec, changes: boolean, _signal: AbortSignal): Promise<HttpResponse> {
    if (!this.tests.has(`${sourcePath}\n${spec.api}`)) return { ok: false, error: { tag: "Denied", message: tr("{1} has no test server.", spec.api) } };
    if (!changes && spec.method !== "GET") return { ok: false, error: { tag: "Denied", message: tr("Sending changes to the test server is turned off.") } };
    this.liveRequests.push(spec);
    return this.liveAnswers[`${spec.api}.${spec.endpoint}`] ?? { ok: false, error: { tag: "Network", message: tr("No server is answering.") } };
  }

  async openDialog(): Promise<StudioFile | null> {
    return this.nextDialogPath === null ? null : this.file(this.nextDialogPath);
  }

  async openPath(path: string): Promise<StudioFile> {
    return this.file(path);
  }

  /** Parent folder the next New project goes into (`null` = cancel). */
  nextProjectParent: string | null = "/projects";

  async createProject(req: CreateProjectRequest): Promise<StudioFile | null> {
    if (this.nextProjectParent === null) return null;
    const problem = projectRequestProblem(req);
    if (problem) throw new Error(problem);
    const dir = joinPath(this.nextProjectParent, req.folder);
    if ([...this.files.keys()].some((k) => k.startsWith(`${dir}/`))) {
      throw new Error(tr("The folder {1} already exists and is not empty.", req.folder));
    }
    for (const f of req.files) this.files.set(joinPath(dir, f.name), f.text);
    return this.file(joinPath(dir, req.main));
  }

  async save(path: string, text: string, expectedHash?: string): Promise<SaveResult> {
    const disk = this.files.get(path);
    if (expectedHash !== undefined && disk !== undefined && textHash(disk) !== expectedHash) {
      return { ok: false, conflict: true, diskText: disk, diskHash: textHash(disk) };
    }
    this.files.set(path, text);
    return { ok: true, hash: textHash(text) };
  }

  async saveAs(text: string, suggestedName: string): Promise<StudioFile | null> {
    const path = this.nextDialogPath ?? suggestedName;
    this.files.set(path, text);
    return this.file(path);
  }

  watch(path: string, onChange: (c: ExternalChange) => void): () => void {
    let set = this.watchers.get(path);
    if (!set) this.watchers.set(path, (set = new Set()));
    set.add(onChange);
    return () => set.delete(onChange);
  }

  async readCompanion(sourcePath: string, fileName: string): Promise<string | null> {
    return this.files.get(joinPath(dirOf(sourcePath), fileName)) ?? null;
  }

  async writeCompanion(sourcePath: string, fileName: string, text: string): Promise<SaveResult> {
    this.files.set(joinPath(dirOf(sourcePath), fileName), text);
    return { ok: true, hash: textHash(text) };
  }

  /** Files in `assets` folders, by full path (A-56). */
  readonly assets = new Map<string, Uint8Array>();

  async listAssets(sourcePath: string): Promise<AssetFile[]> {
    const dir = `${joinPath(dirOf(sourcePath), "assets")}/`;
    return [...this.assets]
      .filter(([k]) => k.startsWith(dir))
      .map(([k, v]) => ({ path: k.slice(dir.length), size: v.length }))
      .sort((a, b) => a.path.localeCompare(b.path));
  }

  async readAsset(sourcePath: string, path: string): Promise<Uint8Array | null> {
    return this.assets.get(`${joinPath(dirOf(sourcePath), "assets")}/${path}`) ?? null;
  }

  async addAsset(sourcePath: string, path: string, bytes: Uint8Array): Promise<void> {
    const at = `${joinPath(dirOf(sourcePath), "assets")}/${path}`;
    if (this.assets.has(at)) throw new Error(tr("{1} is already in the assets folder.", path));
    this.assets.set(at, bytes);
  }

  /** Keys {@link signingKeys} reports. */
  keys: SigningKey[] = [{ name: "dev", keyId: "dev:0123456789abcdef" }];
  /** Requests {@link publish} received (the memory host writes nothing real). */
  readonly published: PublishRequest[] = [];
  /** Answer of the next folder picker. */
  nextFolder: string | null = "/lan/packages";

  async signingKeys(): Promise<SigningKey[]> {
    return this.keys;
  }

  async keyFolder(): Promise<string | null> {
    return "/home/me/.config/gembarq/keys";
  }

  async createSigningKey(name: string): Promise<KeyTrust> {
    if (!/^[a-z0-9][a-z0-9._-]{0,63}$/.test(name)) {
      throw new Error(tr("Use lower-case letters, digits, `.`, `_` and `-`, starting with a letter or digit."));
    }
    if (this.keys.some((k) => k.name === name)) throw new Error(tr("A key named `{1}` already exists. Pick another name.", name));
    const hex = textHash(name).replace(/[^0-9a-f]/g, "").padEnd(16, "0").slice(0, 16);
    this.keys = [...this.keys, { name, keyId: `dev:${hex}` }].sort((a, b) => a.name.localeCompare(b.name));
    return this.keyTrust(name);
  }

  async keyTrust(name: string): Promise<KeyTrust> {
    const k = this.keys.find((x) => x.name === name);
    if (!k) throw new Error(tr("No key named `{1}`", name));
    const folder = "/home/me/.config/gembarq/keys";
    return {
      ...k,
      keyFile: `${folder}/${name}.ed25519`,
      publicFile: `${folder}/${name}.trusted_keys.toml`,
      trustedKeysToml: `[[keys]]\nkey_id = "${k.keyId}"\nalg = "Ed25519"\npublic_key = "PUBLIC-${name}"\n`,
    };
  }

  /** Key ids written by {@link saveTrustFile}, per folder. */
  readonly trustFiles = new Map<string, string[]>();

  async saveTrustFile(name: string): Promise<TrustFileWrite | null> {
    const dir = this.nextFolder;
    if (dir === null) return null;
    const { keyId } = await this.keyTrust(name);
    const ids = this.trustFiles.get(dir) ?? [];
    const added = !ids.includes(keyId);
    if (added) this.trustFiles.set(dir, [...ids, keyId]);
    return { path: joinPath(dir, "trusted_keys.toml"), added, keys: ids.length + (added ? 1 : 0) };
  }

  async pickFolder(): Promise<string | null> {
    return this.nextFolder;
  }

  /** Files saved by {@link exportFile}, by name. Set {@link nextExport} to `null` to cancel. */
  readonly exports = new Map<string, string | Uint8Array>();
  nextExport: string | null = "/exports";

  async exportFile(suggestedName: string, data: string | Uint8Array): Promise<string | null> {
    if (this.nextExport === null) return null;
    const path = joinPath(this.nextExport, suggestedName);
    this.exports.set(path, data);
    return path;
  }

  async writeDocs(sourcePath: string, files: readonly DocFile[]): Promise<string> {
    const dir = joinPath(dirOf(sourcePath), "docs");
    const mark = "<!-- Generated by gembarq-c doc";
    for (const [path, text] of [...this.files]) {
      if (dirOf(path) === dir && text.startsWith(mark) && !files.some((f) => joinPath(dir, f.name) === path)) {
        this.files.delete(path);
      }
    }
    for (const f of files) this.files.set(joinPath(dir, f.name), f.text);
    return dir;
  }

  async publish(req: PublishRequest): Promise<PublishResult> {
    this.published.push(req);
    // Auto sequence: one more than the packages of this name already published here.
    const seq =
      req.sequence ?? this.published.filter((p) => p.name === req.name && p.target.dir === req.target.dir).length;
    const path = joinPath(req.target.dir, `${req.name}-${seq}.gembarq.pkg`);
    this.files.set(path, `(package ${req.name} sequence ${seq})`);
    const key = this.keys.find((k) => k.name === req.key);
    return {
      ok: true,
      path,
      sequence: seq,
      version: /version\s+"([^"]*)"/.exec(req.source)?.[1] ?? "0.0.0",
      digest: `blake3:${textHash(req.source)}`,
      keyId: key?.keyId ?? null,
      warnings: 0,
    };
  }

  /** Simulates an edit made outside Studio. */
  externalWrite(path: string, text: string): void {
    this.files.set(path, text);
    for (const w of this.watchers.get(path) ?? []) w({ text, hash: textHash(text) });
  }
}

function joinPath(dir: string, name: string): string {
  return dir === "" ? name : `${dir}/${name}`;
}

const PLAIN_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]*$/;

/** Why a {@link CreateProjectRequest} cannot be written, or `null`. Hosts check it before writing. */
export function projectRequestProblem(req: CreateProjectRequest): string | null {
  if (!PLAIN_NAME.test(req.folder)) return tr("“{1}” cannot be used as a folder name.", req.folder);
  for (const f of req.files) {
    if (!/^[A-Za-z0-9_.][A-Za-z0-9._-]*$/.test(f.name) || f.name === "." || f.name === "..") {
      return tr("“{1}” cannot be used as a file name.", f.name);
    }
  }
  if (!req.files.some((f) => f.name === req.main)) return tr("{1} is not one of the files.", req.main);
  return null;
}

// --- Browser dev mode -------------------------------------------------------------------

interface FsFileHandle {
  readonly kind?: "file";
  readonly name: string;
  getFile(): Promise<{ text(): Promise<string>; arrayBuffer(): Promise<ArrayBuffer>; size: number; lastModified: number }>;
  createWritable(): Promise<{ write(data: string | Uint8Array<ArrayBuffer>): Promise<void>; close(): Promise<void> }>;
}

interface FsDirHandle {
  readonly kind?: "directory";
  readonly name: string;
  getDirectoryHandle(name: string, opts?: { create?: boolean }): Promise<FsDirHandle>;
  getFileHandle(name: string, opts?: { create?: boolean }): Promise<FsFileHandle>;
  keys(): AsyncIterableIterator<string>;
  values(): AsyncIterableIterator<FsFileHandle | FsDirHandle>;
}

interface FsWindow {
  showOpenFilePicker?(opts: unknown): Promise<FsFileHandle[]>;
  showSaveFilePicker?(opts: unknown): Promise<FsFileHandle>;
  showDirectoryPicker?(opts: unknown): Promise<FsDirHandle>;
}

const PICKER_TYPES = [{ description: "Gembarq", accept: { "text/plain": [".gembarq"] } }];

/**
 * Browser dev mode (D-01). Uses the File System Access API where the browser has it (Chromium):
 * real save and polling for external changes. Elsewhere, Open uses a file input and Save
 * downloads the file.
 */
export class BrowserStudioHost implements StudioHost {
  readonly kind = "browser" as const;
  private readonly handles = new Map<string, FsFileHandle>();
  private readonly lastWritten = new Map<string, string>();
  /** Folders of projects created here, so the mocks file next to the source can be read. */
  private readonly dirs = new Map<string, FsDirHandle>();

  /** Only where the browser can write folders (Chromium's File System Access API). */
  readonly createProject?: (req: CreateProjectRequest) => Promise<StudioFile | null>;

  constructor(
    private readonly win: Window & FsWindow = window as Window & FsWindow,
    private readonly pollMs = 1500,
  ) {
    const pick = win.showDirectoryPicker?.bind(win);
    if (pick) this.createProject = (req) => this.writeProject(pick, req);
  }

  /**
   * Browser dev mode talks to the model server directly. Ollama only answers pages it trusts:
   * start it with `OLLAMA_ORIGINS` set to this page's origin.
   */
  async chat(req: ChatRequest): Promise<string> {
    assertLoopback(req.url);
    let res: Response;
    try {
      res = await this.win.fetch(chatEndpoint(req.url), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: chatBody(req, req.messages),
      });
    } catch {
      throw new Error(tr("No model server is answering at {1}. Is it running?", req.url));
    }
    if (!res.ok) throw new Error(tr("The model server answered {1}: {2}", res.status, (await res.text()).slice(0, 200)));
    return replyText(await res.json());
  }

  private async writeProject(
    pick: (opts: unknown) => Promise<FsDirHandle>,
    req: CreateProjectRequest,
  ): Promise<StudioFile | null> {
    const problem = projectRequestProblem(req);
    if (problem) throw new Error(problem);
    let parent: FsDirHandle;
    try {
      parent = await pick({ mode: "readwrite", id: "gembarq-projects" });
    } catch {
      return null;
    }
    const dir = await parent.getDirectoryHandle(req.folder, { create: true });
    for await (const _ of dir.keys()) {
      throw new Error(tr("The folder {1} already exists and is not empty.", req.folder));
    }
    let main: FsFileHandle | null = null;
    for (const f of req.files) {
      const h = await dir.getFileHandle(f.name, { create: true });
      const w = await h.createWritable();
      await w.write(f.text);
      await w.close();
      if (f.name === req.main) main = h;
    }
    const text = req.files.find((f) => f.name === req.main)?.text ?? "";
    // Browsers expose no real paths; the folder name keeps the title bar honest.
    const path = `${req.folder}/${req.main}`;
    if (main) this.handles.set(path, main);
    this.dirs.set(path, dir);
    return { path, name: req.main, text, hash: textHash(text) };
  }

  async initialFile(): Promise<StudioFile | null> {
    return null;
  }

  async openDialog(): Promise<StudioFile | null> {
    if (this.win.showOpenFilePicker) {
      let handles: FsFileHandle[];
      try {
        handles = await this.win.showOpenFilePicker({ types: PICKER_TYPES, multiple: false });
      } catch {
        return null;
      }
      const h = handles[0];
      if (!h) return null;
      const text = await (await h.getFile()).text();
      this.handles.set(h.name, h);
      return { path: h.name, name: h.name, text, hash: textHash(text) };
    }
    return new Promise((resolve) => {
      const input = this.win.document.createElement("input");
      input.type = "file";
      input.accept = ".gembarq";
      input.onchange = async () => {
        const f = input.files?.[0];
        if (!f) return resolve(null);
        const text = await f.text();
        resolve({ path: f.name, name: f.name, text, hash: textHash(text) });
      };
      input.click();
    });
  }

  async save(path: string, text: string, expectedHash?: string): Promise<SaveResult> {
    const h = this.handles.get(path);
    if (!h) {
      this.download(path, text);
      return { ok: true, hash: textHash(text) };
    }
    const disk = await (await h.getFile()).text();
    if (expectedHash !== undefined && textHash(disk) !== expectedHash) {
      return { ok: false, conflict: true, diskText: disk, diskHash: textHash(disk) };
    }
    const w = await h.createWritable();
    await w.write(text);
    await w.close();
    this.lastWritten.set(path, text);
    return { ok: true, hash: textHash(text) };
  }

  async saveAs(text: string, suggestedName: string): Promise<StudioFile | null> {
    if (!this.win.showSaveFilePicker) {
      this.download(suggestedName, text);
      return { path: suggestedName, name: suggestedName, text, hash: textHash(text) };
    }
    let h: FsFileHandle;
    try {
      h = await this.win.showSaveFilePicker({ types: PICKER_TYPES, suggestedName });
    } catch {
      return null;
    }
    this.handles.set(h.name, h);
    const res = await this.save(h.name, text);
    return res.ok ? { path: h.name, name: h.name, text, hash: textHash(text) } : null;
  }

  watch(path: string, onChange: (c: ExternalChange) => void): () => void {
    const h = this.handles.get(path);
    if (!h) return () => {};
    let last: number | undefined;
    let stopped = false;
    const timer = this.win.setInterval(async () => {
      const f = await h.getFile();
      if (stopped) return;
      if (last !== undefined && f.lastModified !== last) {
        const text = await f.text();
        if (text !== this.lastWritten.get(path)) onChange({ text, hash: textHash(text) });
      }
      last = f.lastModified;
    }, this.pollMs);
    return () => {
      stopped = true;
      this.win.clearInterval(timer);
    };
  }

  /** Reads the mocks file of a project created in this session (other files have no folder). */
  async readCompanion(sourcePath: string, fileName: string): Promise<string | null> {
    const dir = this.dirs.get(sourcePath);
    if (!dir) return null;
    try {
      return await (await (await dir.getFileHandle(fileName)).getFile()).text();
    } catch {
      return null;
    }
  }

  /** The `assets` folder of a project created here; other files come without their folder. */
  async listAssets(sourcePath: string): Promise<AssetFile[] | null> {
    const dir = this.dirs.get(sourcePath);
    if (!dir) return null;
    const out: AssetFile[] = [];
    const walk = async (d: FsDirHandle, prefix: string): Promise<void> => {
      for await (const h of d.values()) {
        if (h.name.startsWith(".")) continue;
        if ("getFile" in h) out.push({ path: prefix + h.name, size: (await h.getFile()).size });
        else await walk(h, `${prefix}${h.name}/`);
      }
    };
    const assets = await dir.getDirectoryHandle("assets").catch(() => null);
    if (assets) await walk(assets, "");
    return out.sort((a, b) => a.path.localeCompare(b.path));
  }

  async readAsset(sourcePath: string, path: string): Promise<Uint8Array | null> {
    const names = path.split("/");
    try {
      let dir = await this.dirs.get(sourcePath)?.getDirectoryHandle("assets");
      for (const n of names.slice(0, -1)) dir = await dir?.getDirectoryHandle(n);
      const file = await (await dir?.getFileHandle(names.at(-1) ?? ""))?.getFile();
      return file ? new Uint8Array(await file.arrayBuffer()) : null;
    } catch {
      return null;
    }
  }

  async addAsset(sourcePath: string, path: string, bytes: Uint8Array): Promise<void> {
    const dir = this.dirs.get(sourcePath);
    if (!dir) throw new Error(tr("This browser has only the one file open, so nothing can be added next to it."));
    if (path.includes("/")) throw new Error(tr("“{1}” cannot be used as a file name.", path));
    if (await this.readAsset(sourcePath, path)) throw new Error(tr("{1} is already in the assets folder.", path));
    const h = await (await dir.getDirectoryHandle("assets", { create: true })).getFileHandle(path, { create: true });
    const w = await h.createWritable();
    await w.write(new Uint8Array(bytes));
    await w.close();
  }

  async exportFile(suggestedName: string, data: string | Uint8Array): Promise<string | null> {
    if (!this.win.showSaveFilePicker) {
      this.download(suggestedName, data);
      return suggestedName;
    }
    let h: FsFileHandle;
    try {
      h = await this.win.showSaveFilePicker({ suggestedName });
    } catch {
      return null;
    }
    const w = await h.createWritable();
    await w.write(data as string);
    await w.close();
    return h.name;
  }

  private download(name: string, data: string | Uint8Array): void {
    const part: BlobPart = typeof data === "string" ? data : new Uint8Array(data);
    const url = URL.createObjectURL(new Blob([part], { type: typeof data === "string" ? "text/plain" : "application/octet-stream" }));
    const a = this.win.document.createElement("a");
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  }
}
