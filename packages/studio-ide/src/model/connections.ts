/**
 * Server connections in plain words (A-49): what the connection forms show and the edit commands
 * they send. Pure; the forms are `ConnectDialog.svelte` and the Inspector.
 */
import { texts, tr } from "../i18n/index.js";
import type { ApiView, EditCommand, EndpointView, ParamSpec, ParamView, PropView, SettingSpec, ViewModel } from "@gembarq/ir-types/edit";
import type { RecordedCall } from "../preview/call-detail.js";
import { emptyScenarioFile, parseScenarioFile, type MockResponseRule, type MockScenarioFile } from "@gembarq/mock-sim";
import { textOf, textSource } from "./forms.js";
import { detectCase, knownTypes, parseSample, pascalName, shapeOf, singular, snakeName, takenNames, typesFor, typesOf, type JsonCase, type SampleTypes, type Shape } from "./sample-types.js";
import { unquote } from "./outline.js";

// ---- waiting ------------------------------------------------------------------------------

/** What the Instancer does without a `timeout` or `backoff` setting (RFC-001 §10.4). */
const DEFAULT_TIMEOUT = 30_000;
const DEFAULT_BACKOFF = 250;
const MAX_BACKOFF = 30_000;
const MAX_RETRIES = 10;

const settingOf = (settings: readonly PropView[], name: string): string | undefined => settings.find((s) => s.name === name)?.exprSrc.trim();

const UNIT_MS = { ms: 1, s: 1000, m: 60_000, h: 3_600_000 } as const;

/** `1m30s` → 90000; `null` for anything but a written length of time. */
export function durationMs(src: string): number | null {
  if (!/^(\d+(ms|s|m|h))+$/.test(src.trim())) return null;
  return [...src.matchAll(/(\d+)(ms|s|m|h)/g)].reduce((n, m) => n + Number(m[1]) * UNIT_MS[m[2] as keyof typeof UNIT_MS], 0);
}

export interface Retry {
  readonly max: number;
  readonly backoffMs: number;
}

/** `{ max: 2, backoff: 250ms }`; `null` when it is worked out by the app. */
export function retryOf(src: string | undefined): Retry | null {
  if (src === undefined) return { max: 0, backoffMs: DEFAULT_BACKOFF };
  const max = /\bmax\s*:\s*(\d+)\s*[,}\n]/.exec(src);
  const backoff = /\bbackoff\s*:\s*([^,}\n]+)/.exec(src);
  const ms = backoff ? durationMs(backoff[1]!.trim()) : DEFAULT_BACKOFF;
  if ((/\bmax\b/.test(src) && !max) || ms === null) return null;
  return { max: max ? Number(max[1]) : 0, backoffMs: ms };
}

/** The longest an operator can wait for an answer: every try times out, with the pauses between. */
export function longestWait(timeoutMs: number, retry: Retry): number {
  const again = Math.min(retry.max, MAX_RETRIES);
  let ms = timeoutMs * (again + 1);
  for (let i = 0; i < again; i++) ms += Math.min(retry.backoffMs * 2 ** i, MAX_BACKOFF);
  return ms;
}

const SAFE_TWICE = new Set(["GET", "PUT", "DELETE"]);

/** Whether a failed try is repeated: only when sending it twice does no harm. */
export function triesAgain(ep: Pick<EndpointView, "method" | "settings">): boolean {
  return SAFE_TWICE.has(ep.method) || settingOf(ep.settings, "idempotent") === "true";
}

/** The longest wait of a request (or of any request of the api), `null` if it can't be read. */
export function waitOf(api: ApiView, ep?: EndpointView): number | null {
  const own = (name: string): string | undefined => (ep ? settingOf(ep.settings, name) : undefined) ?? settingOf(api.settings, name);
  const t = own("timeout");
  const timeout = t === undefined ? DEFAULT_TIMEOUT : durationMs(t);
  const retry = !ep || triesAgain(ep) ? retryOf(own("retry")) : { max: 0, backoffMs: 0 };
  return timeout === null || retry === null ? null : longestWait(timeout, retry);
}

/** `15750` → `15.8 seconds`; never less than the real time. */
export function waitWords(ms: number): string {
  const s = Math.ceil(ms / 100) / 10;
  if (s < 120) return s === 1 ? tr("1 second") : tr("{1} seconds", s);
  return tr("{1} minutes", Math.ceil(s / 6) / 10);
}

// ---- the server ---------------------------------------------------------------------------

/** What the server form holds. `null` = written in code in a way the form can't show. */
export interface ServerForm {
  name: string;
  /** `http://erp.local:8080`. */
  address: string | null;
  /** Each PC can set its own address in `instancer.toml`. */
  perPc: boolean;
  /** Name of the sign-in profile on each PC; empty = no sign-in. */
  profile: string | null;
  /** Seconds one try may take. */
  timeout: string | null;
  /** How often to try again. */
  retries: string | null;
}

export function newServer(view: ViewModel): ServerForm {
  let name = "Server";
  for (let i = 2; takenNames(view).has(name); i++) name = `Server${i}`;
  return { name, address: "", perPc: true, profile: "", timeout: "5", retries: "2" };
}

/** The form for an existing connection. */
export function serverForm(view: ViewModel, api: ApiView): ServerForm {
  const base = settingOf(api.settings, "base_url");
  const cfg = /^config\.(\w+)$/.exec(base ?? "")?.[1];
  const field = cfg ? view.config.find((f) => f.name === cfg) : undefined;
  const auth = settingOf(api.settings, "auth") ?? "none";
  const t = settingOf(api.settings, "timeout");
  const ms = t === undefined ? DEFAULT_TIMEOUT : durationMs(t);
  const retry = retryOf(settingOf(api.settings, "retry"));
  return {
    name: api.name,
    address: field ? (field.initSrc ? textOf(field.initSrc) : "") : base === undefined ? "" : textOf(base),
    perPc: cfg !== undefined,
    profile: auth === "none" ? "" : (/^profile\("([^"]*)"\)$/.exec(auth)?.[1] ?? null),
    timeout: ms === null ? null : String(ms / 1000),
    retries: retry === null ? null : String(retry.max),
  };
}

const IDENT = /^[A-Za-z][A-Za-z0-9_]*$/;
const RESERVED = new Set("app version start type enum config global local api behaviors events station layout title on as when else is set reset let goto wait stop for in match if then and or not await true false none change writable_by drop_if_busy cancel_previous queue".split(" "));

/** Why a name can't be used, or `null`. */
export function nameProblem(name: string, taken: ReadonlySet<string>): string | null {
  const n = name.trim();
  if (!n) return tr("Give it a name.");
  if (!IDENT.test(n)) return tr("Use letters, digits and _ only, and start with a letter.");
  if (RESERVED.has(n)) return tr("“{1}” is a word of the language. Pick another name.", n);
  return taken.has(n) ? tr("“{1}” is already used in this app. Pick another name.", n) : null;
}

export function addressProblem(address: string, perPc: boolean): string | null {
  const a = address.trim();
  if (!a) return perPc ? null : tr("Type the server's address, or let each PC set it.");
  if (!/^https?:\/\//i.test(a)) return tr("Start with http:// or https://.");
  let url: URL;
  try {
    url = new URL(a);
  } catch {
    return tr("This is not a full address. Example: http://erp.local:8080");
  }
  // The source of an app is readable on every PC it runs on.
  if (url.username || url.password) return tr("Leave the user name and password out. Sign-in is set on each PC.");
  return url.search || url.hash ? tr("Leave out everything from ? or # on. It belongs to a request.") : null;
}

const secondsProblem = (v: string): string | null => {
  const n = Number(v);
  return v.trim() && Number.isFinite(n) && n >= 0.1 && n <= 600 ? null : tr("Type a number of seconds from 0.1 to 600.");
};

export type ServerProblems = Partial<Record<"name" | "address" | "profile" | "timeout" | "retries", string>>;

/** What is still wrong with the form, by field. `existing`: the name is not up for change. */
export function serverProblems(f: ServerForm, view: ViewModel, existing = false): ServerProblems {
  const out: ServerProblems = {};
  const put = (k: keyof ServerProblems, p: string | null): void => {
    if (p) out[k] = p;
  };
  if (!existing) put("name", nameProblem(f.name, takenNames(view)));
  if (f.address !== null) put("address", addressProblem(f.address, f.perPc));
  if (f.profile) put("profile", /^[\w-]+$/.test(f.profile) ? null : tr("Use letters, digits, _ and - only."));
  if (f.timeout !== null) put("timeout", secondsProblem(f.timeout));
  if (f.retries !== null && !/^\d+$/.test(f.retries.trim())) out.retries = tr("Type a whole number, 0 for never.");
  else if (Number(f.retries) > MAX_RETRIES) out.retries = tr("Type {1} or less.", MAX_RETRIES);
  return out;
}

/** The longest wait with the form's values, or `null` while they are not numbers. */
export function formWait(f: ServerForm, backoffMs = DEFAULT_BACKOFF): number | null {
  if (f.timeout === null || f.retries === null || secondsProblem(f.timeout) || !/^\d+$/.test(f.retries.trim())) return null;
  return longestWait(Number(f.timeout) * 1000, { max: Number(f.retries), backoffMs });
}

const durationSrc = (seconds: string): string => {
  const ms = Math.round(Number(seconds) * 1000);
  return ms % 1000 ? `${ms}ms` : `${ms / 1000}s`;
};

/** An address without the slashes at its end: paths start with one. */
const cleanAddress = (a: string): string => a.trim().replace(/\/+$/, "");

/** Whether two addresses are the same server (scheme, host and port). */
export function sameServer(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    return false;
  }
}

/** Text for a `"…"` literal that must not be read as a template. */
const plainSource = (s: string): string => textSource(s.replace(/[{}]/g, "$&$&"));

/**
 * The command that writes the form, `null` if nothing changed. Settings the form can't show, or
 * that did not change, stay as they are.
 */
export function serverCommand(f: ServerForm, view: ViewModel, api?: ApiView): EditCommand | null {
  const was = api ? serverForm(view, api) : null;
  const settings: SettingSpec[] = [];
  let config: Extract<EditCommand, { kind: "upsert_api" }>["config"];
  if (f.address !== null && (!was || was.address !== f.address || was.perPc !== f.perPc)) {
    const address = cleanAddress(f.address);
    const initSrc = address ? plainSource(address) : "";
    if (f.perPc) {
      const now = was?.perPc ? /^config\.(\w+)$/.exec(settingOf(api!.settings, "base_url") ?? "")?.[1] : undefined;
      if (now) config = { name: now, typeSrc: "String", initSrc };
      else {
        let name = `${snakeName(f.name)}_url`;
        for (let i = 2; view.config.some((c) => c.name === name); i++) name = `${snakeName(f.name)}_url_${i}`;
        config = { name, typeSrc: "String", initSrc };
        settings.push({ name: "base_url", exprSrc: `config.${name}` });
      }
    } else {
      settings.push({ name: "base_url", exprSrc: initSrc });
    }
  }
  if (f.profile !== null && f.profile !== (was?.profile ?? "")) settings.push({ name: "auth", exprSrc: f.profile ? `profile(${textSource(f.profile)})` : null });
  if (f.timeout !== null && f.timeout !== was?.timeout) settings.push({ name: "timeout", exprSrc: durationSrc(f.timeout) });
  if (f.retries !== null && f.retries !== (was?.retries ?? "0")) {
    const backoff = retryOf(api && settingOf(api.settings, "retry"))?.backoffMs ?? DEFAULT_BACKOFF;
    settings.push({ name: "retry", exprSrc: Number(f.retries) ? `{ max: ${Number(f.retries)}, backoff: ${backoff}ms }` : null });
  }
  if (api && !settings.length && !config) return null;
  return { kind: "upsert_api", api: { name: f.name.trim(), settings }, ...(config ? { config } : {}) };
}

/** Where a connection's requests go, in words. */
export function addressWords(view: ViewModel, api: ApiView): string {
  const base = settingOf(api.settings, "base_url");
  if (base === undefined) return tr("No address yet");
  const cfg = /^config\.(\w+)$/.exec(base)?.[1];
  if (!cfg) return textOf(base) ?? base;
  const init = view.config.find((f) => f.name === cfg)?.initSrc;
  return init ? tr("{1}, unless the PC sets another", unquote(init)) : tr("Set on each PC");
}

/**
 * What to put in `instancer.toml` on each client PC for a connection, or `null` if nothing. The
 * key itself is never written here: it lives in an environment variable of the PC.
 */
export function pcSetup(view: ViewModel, api: ApiView): string | null {
  const out: string[] = [];
  const cfg = /^config\.(\w+)$/.exec(settingOf(api.settings, "base_url") ?? "")?.[1];
  if (cfg) {
    const init = view.config.find((f) => f.name === cfg)?.initSrc;
    out.push("[config]", `${cfg} = ${JSON.stringify((init && textOf(init)) || "http://server.local")}`);
  }
  const profile = /^profile\("([\w-]+)"\)$/.exec(settingOf(api.settings, "auth") ?? "")?.[1];
  if (profile) {
    if (out.length) out.push("");
    const env = `env:GEMBARQ_${profile.toUpperCase().replace(/-/g, "_")}`;
    out.push(
      `[profiles.${profile}]`,
      `headers = { "X-Api-Key" = "${env}_KEY" }`,
      "# A token instead:",
      `# bearer = "${env}_TOKEN"`,
      "# A user name and password instead:",
      `# basic = { user = "station-7", password = "${env}_PASSWORD" }`,
    );
  }
  return out.length ? out.join("\n") : null;
}

// ---- a request ----------------------------------------------------------------------------

export const METHODS = texts(["label"], [
  { id: "GET", label: "Read something", hint: "GET" },
  { id: "POST", label: "Send or create something", hint: "POST" },
  { id: "PUT", label: "Replace something", hint: "PUT" },
  { id: "PATCH", label: "Change part of something", hint: "PATCH" },
  { id: "DELETE", label: "Delete something", hint: "DELETE" },
] as const);

export type Method = (typeof METHODS)[number]["id"];

/** A value sent after `?` or in a header. */
export interface ValueRow {
  /** Its name on the server, such as `page` or `If-Match`. */
  name: string;
  type: string;
  optional: boolean;
  /** Its name in the app when it has one already: calls keep working when the server's name changes. */
  own?: string;
  /** The value it had in a pasted address, as source (`2`, `"open"`), to start with in the event. */
  example?: string;
}

/** What is sent or answered: nothing, one of the app's types, or whatever a pasted sample shows. */
export type Content = { kind: "none" } | { kind: "type"; src: string } | { kind: "sample"; text: string };

export interface RequestForm {
  name: string;
  method: Method;
  path: string;
  /** Types of the `{names}` in the path. */
  pathTypes: Record<string, string>;
  /** Values after `?`. */
  query: ValueRow[];
  /** Values sent in headers. */
  headers: ValueRow[];
  /** The body (POST, PUT and PATCH). */
  body: Content;
  answer: Content;
  /** Fields without a value are left out instead of sent as `null` (A-64). */
  leaveOut: boolean;
  /** Sending it twice does no harm, so it may be tried again. */
  twice: boolean;
  /** The text of the answer that says whether it went well, and what it is then (A-82). */
  okWhen: { field: string; text: string } | null;
}

const OK_WHEN = /^\{\s*field:\s*("(?:[^"\\]|\\.)*")\s*,\s*text:\s*("(?:[^"\\]|\\.)*")\s*,?\s*\}$/;

function okWhenOf(ep: EndpointView): RequestForm["okWhen"] {
  const m = OK_WHEN.exec(settingOf(ep.settings, "ok_when")?.trim() ?? "");
  const [field, text] = [textOf(m?.[1] ?? ""), textOf(m?.[2] ?? "")];
  return field === null || text === null ? null : { field, text };
}

export const VALUE_TYPES = texts(["label"], [
  { src: "String", label: "Text" },
  { src: "Int", label: "Whole number" },
  { src: "Float", label: "Number with decimals" },
  { src: "Bool", label: "Yes or no" },
] as const);

/** What a value after `?` or in a header can be: also one of the app's lists of choices, or several of them. */
export function valueTypes(view: ViewModel): { src: string; label: string }[] {
  const one = [...VALUE_TYPES, ...view.enums.map((e) => ({ src: e.name, label: e.name }))];
  return [...one, ...one.filter((t) => t.src !== "Bool" && t.src !== "Float").map((t) => ({ src: `List<${t.src}>`, label: SEVERAL[t.src] ?? tr("Several of {1}", t.label) }))];
}
const SEVERAL: Readonly<Record<string, string>> = texts("all", { String: "Several texts", Int: "Several whole numbers" });

export const hasBody = (m: string): boolean => m === "POST" || m === "PUT" || m === "PATCH";

/** `/lines/{line}/items` → `["line"]`. */
export function pathNames(path: string): string[] {
  return [...new Set([...path.matchAll(/\{(\w*)\}/g)].map((m) => m[1]!).filter(Boolean))];
}

export function newRequest(): RequestForm {
  return { name: "", method: "GET", path: "/", pathTypes: {}, query: [], headers: [], body: { kind: "sample", text: "" }, answer: { kind: "sample", text: "" }, leaveOut: false, twice: false, okWhen: null };
}

/** An example nobody pasted stands for "nothing". */
const isNothing = (c: Content): boolean => c.kind === "none" || (c.kind === "sample" && !c.text.trim());

const contentOf = (ty: string | undefined): Content => (ty === undefined || ty === "Unit" ? { kind: "none" } : { kind: "type", src: ty });

/** The form for an existing request, or `null` if it uses something only the code can show. */
export function requestForm(ep: EndpointView): RequestForm | null {
  if (!METHODS.some((m) => m.id === ep.method) || (ep.bodyMode && ep.bodyMode !== "json")) return null;
  const inPath = new Set(pathNames(ep.path));
  const rest = ep.params.filter((p) => !inPath.has(p.name));
  const body = hasBody(ep.method);
  const place = (p: ParamView): string => p.kind ?? (body ? "body" : "query");
  const at = (where: string): ParamView[] => rest.filter((p) => place(p) === where);
  // Files, and a body where none is usual, are kept to the code.
  if (rest.some((p) => !["query", "header", "body"].includes(place(p))) || at("body").length > (body ? 1 : 0)) return null;
  const rows = (where: string): ValueRow[] => at(where).map((p) => ({ name: p.wire ?? p.name, type: p.typeSrc.replace(/\?$/, ""), optional: p.typeSrc.endsWith("?"), own: p.name }));
  return {
    name: ep.name,
    method: ep.method as Method,
    path: ep.path,
    pathTypes: Object.fromEntries(ep.params.filter((p) => inPath.has(p.name)).map((p) => [p.name, p.typeSrc])),
    query: rows("query"),
    headers: rows("header"),
    body: body ? contentOf(at("body")[0]?.typeSrc) : { kind: "sample", text: "" },
    answer: contentOf(ep.responseSrc),
    leaveOut: settingOf(ep.settings, "omit_none") === "true",
    twice: triesAgain(ep),
    okWhen: okWhenOf(ep),
  };
}

/** `/lines/{line}/items` → `items`: a name for a request from its path. */
export function nameFromPath(path: string, method: Method): string {
  const last = path.split(/[?#]/)[0]!.split("/").filter((p) => p && !p.startsWith("{")).at(-1);
  if (!last) return "";
  const n = snakeName(last);
  const byKey = /\}\/?$/.test(path);
  const verb = { GET: "", POST: "send_", PUT: "save_", PATCH: "change_", DELETE: "delete_" }[method];
  const out = verb + (byKey || method !== "GET" ? singular(n) : n);
  return RESERVED.has(out) ? `get_${out}` : out;
}

export type RequestProblems = Partial<Record<"name" | "path" | "query" | "headers" | "body" | "answer", string>>;

/**
 * The app's name for something the server calls `server`: the same one when it can be, or else one
 * like it (`If-Match` → `if_match`), which is then written with `as "If-Match"`.
 */
export function ownName(server: string, taken: ReadonlySet<string>): string {
  const base = IDENT.test(server) && !RESERVED.has(server) ? server : RESERVED.has(snakeName(server)) ? `${snakeName(server)}_value` : snakeName(server);
  let name = base;
  for (let i = 2; taken.has(name); i++) name = `${base}_${i}`;
  return name;
}

/** The parameters of the rows, after the ones in `taken`; `taken` grows. */
function rowParams(rows: readonly ValueRow[], taken: Set<string>, kind: string | null): ParamSpec[] {
  return rows.map((q) => {
    const server = q.name.trim();
    const name = q.own ?? ownName(server, taken);
    taken.add(name);
    return { name, typeSrc: `${q.type}${q.optional ? "?" : ""}`, ...(kind ? { kind } : {}), ...(name === server ? {} : { wire: server }) };
  });
}

/** Headers that are not the app's to write. */
const NOT_A_HEADER: Readonly<Record<string, string>> = texts("all", {
  authorization: "The key is part of the server's sign-in: change the server and turn on “The server asks for a key”.",
  cookie: "An app can't send cookies itself. Use the server's sign-in.",
  "content-type": "Studio works this one out. Leave it away.",
  "content-length": "Studio works this one out. Leave it away.",
  host: "Studio works this one out. Leave it away.",
});

function rowProblem(rows: readonly ValueRow[], header: boolean): string | null {
  const names = new Set<string>();
  for (const q of rows) {
    const n = q.name.trim();
    const key = header ? n.toLowerCase() : n;
    if (!n) return tr("Give it the name the server uses.");
    if (header && !/^[\w-]+$/.test(n)) return tr("A header name has letters, digits and dashes, such as If-Match.");
    if (header && NOT_A_HEADER[key]) return NOT_A_HEADER[key];
    if (/["\\]/.test(n)) return tr("Leave out quotes and backslashes.");
    if (names.has(key)) return tr("“{1}” is there twice.", n);
    names.add(key);
  }
  return null;
}

export function requestProblems(f: RequestForm, api: ApiView | null, editing?: string): RequestProblems {
  const out: RequestProblems = {};
  const others = new Set((api?.endpoints ?? []).map((e) => e.name).filter((n) => n !== editing));
  // A name written by hand can be a word of the language; it stays as it is.
  const name = f.name === editing ? null : nameProblem(f.name, others);
  if (name) out.name = name.replace("in this app", "in this connection");
  if (!f.path.startsWith("/")) out.path = tr("Start with /. The server's address goes in front of it.");
  else if (/[\s"\\]/.test(f.path)) out.path = tr("A path has no spaces, quotes or backslashes.");
  else if (f.path.includes("?")) out.path = tr("Leave out everything from ? on, and add those values below.");
  else if (/[{}]/.test(f.path.replace(/\{[A-Za-z]\w*\}/g, ""))) out.path = tr("Write a changing part as {name}, such as /items/{serial}.");
  const query = rowProblem(f.query, false);
  if (query) out.query = query;
  const headers = rowProblem(f.headers, true);
  if (headers) out.headers = headers;
  const sample = (c: Content, what: "body" | "answer"): void => {
    if (c.kind !== "sample") return;
    if (isNothing(c)) {
      // In a new request an empty example stands for nothing. A request in use says so itself.
      if (editing !== undefined) out[what] = tr("Paste an example, or choose Nothing.");
      return;
    }
    const p = parseSample(c.text);
    if (!p.ok) out[what] = p.message;
  };
  if (hasBody(f.method)) sample(f.body, "body");
  sample(f.answer, "answer");
  return out;
}

export interface RequestPlan {
  readonly command: EditCommand;
  /** Types read from the samples, for the form's preview. */
  readonly answer: SampleTypes | null;
  readonly body: SampleTypes | null;
  /** The pasted answer: the preview gives it as is. */
  readonly sample: { readonly value: unknown } | null;
}

/** A record whose fields can all be left out. */
function anyFields(s: Shape): Shape {
  return s.k === "record" ? { ...s, fields: new Map([...s.fields].map(([k, x]) => [k, x.k === "opt" || x.k === "any" ? x : { k: "opt", of: x }])) } : s;
}

/** The command that writes a request, with the types its samples need. Call it with a form that has no problems. */
export function planRequest(f: RequestForm, view: ViewModel, api: ApiView, was?: EndpointView): RequestPlan {
  const body = hasBody(f.method);
  const read = (c: Content): { value: unknown } | null => {
    if (c.kind !== "sample") return null;
    const p = parseSample(c.text);
    return p.ok ? { value: p.value } : null;
  };
  const answerSample = read(f.answer);
  const bodySample = body ? read(f.body) : null;
  const caseSrc = settingOf(api.settings, "json_case");
  // The first request tells how this server spells names; later ones follow it.
  const first = caseSrc === undefined && api.endpoints.every((e) => e.name === was?.name);
  const found = [answerSample, bodySample].flatMap((x) => (x ? [x.value] : []));
  const written = caseSrc === undefined ? null : (textOf(caseSrc) as JsonCase | "snake");
  const jsonCase: JsonCase = first ? detectCase(found) : written === "snake" ? null : written;
  const taken = takenNames(view);
  const known = knownTypes(view);
  const noun = pascalName(f.name.replace(/^(get|read|fetch|load|list|find)_(?=\w)/, ""));
  const answer = answerSample ? typesFor(answerSample.value, body || f.method === "DELETE" ? `${noun}Answer` : noun, jsonCase, taken, known) : null;
  const leaveOut = body && f.leaveOut;
  // A change sends only what is new, so each of its fields can be empty.
  const bodyShape = bodySample && shapeOf(bodySample.value);
  const sent = bodyShape ? typesOf(leaveOut && f.method === "PATCH" ? anyFields(bodyShape) : bodyShape, `${noun}Request`, jsonCase, taken, known, true) : null;

  const src = (c: Content, t: SampleTypes | null): string => (c.kind === "type" ? c.src : (t?.typeSrc ?? "Unit"));
  const params: ParamSpec[] = pathNames(f.path).map((n) => ({ name: n, typeSrc: f.pathTypes[n] ?? "String" }));
  const inPath = new Set(pathNames(f.path));
  const names = new Set([...inPath, ...[...f.query, ...f.headers].flatMap((q) => q.own ?? [])]);
  // What is sent keeps its name in the app, so that calls keep working.
  const oldBody = was && hasBody(was.method) ? was.params.find((p) => !inPath.has(p.name) && (p.kind ?? "body") === "body") : undefined;
  if (oldBody) names.add(oldBody.name);
  params.push(...rowParams(f.query, names, body ? "query" : null), ...rowParams(f.headers, names, "header"));
  if (body && !isNothing(f.body)) params.push({ name: oldBody?.name ?? ownName("data", names), typeSrc: src(f.body, sent), ...(oldBody?.kind ? { kind: oldBody.kind } : {}) });
  const settings = (was?.settings ?? []).filter((s) => s.name !== "idempotent" && (s.name !== "omit_none" || (!leaveOut && s.exprSrc.trim() !== "true"))).map((s) => ({ name: s.name, exprSrc: s.exprSrc }));
  if (leaveOut) settings.push({ name: "omit_none", exprSrc: "true" });
  const says = settings.findIndex((s) => s.name === "ok_when");
  // One that the form cannot read is kept as it is.
  if (says >= 0 && was && okWhenOf(was)) settings.splice(says, 1);
  if (f.okWhen) settings.push({ name: "ok_when", exprSrc: `{ field: ${textSource(f.okWhen.field)}, text: ${textSource(f.okWhen.text)} }` });
  const old = was && settingOf(was.settings, "idempotent");
  if (SAFE_TWICE.has(f.method)) {
    if (old !== undefined && was?.method === f.method) settings.push({ name: "idempotent", exprSrc: old });
  } else if (f.twice) settings.push({ name: "idempotent", exprSrc: "true" });
  return {
    command: {
      kind: "upsert_endpoint",
      api: api.node,
      endpoint: { name: f.name.trim(), method: f.method, path: f.path, params, ...(was?.bodyMode && body ? { bodyMode: was.bodyMode } : {}), responseSrc: src(f.answer, answer), settings },
      decls: [...(answer?.decls ?? []), ...(sent?.decls ?? [])],
      apiSettings: first && jsonCase ? [{ name: "json_case", exprSrc: `"${jsonCase}"` }] : [],
    },
    answer,
    body: sent,
    sample: answerSample,
  };
}

/** One line about a request: `Reads /items/{serial}, answers with Item`. */
export function requestWords(ep: EndpointView): string {
  const does: Readonly<Record<string, string>> = {
    GET: tr("Reads {1}", ep.path),
    POST: tr("Sends to {1}", ep.path),
    PUT: tr("Replaces {1}", ep.path),
    PATCH: tr("Changes {1}", ep.path),
    DELETE: tr("Deletes {1}", ep.path),
    SSE: tr("Listens to {1}", ep.path),
  };
  return does[ep.method] ?? `${ep.method} ${ep.path}`;
}

// ---- mock answers -------------------------------------------------------------------------

/**
 * Puts a pasted sample into the scenarios as the answer to `Api.request`. `null` = the mocks
 * file has errors, so it is left alone.
 */
export function withMockAnswer(mocksText: string | null, key: string, value: unknown): string | null {
  const rule: MockResponseRule = { status: 200, body: value };
  let file: MockScenarioFile = emptyScenarioFile();
  if (mocksText?.trim()) {
    const parsed = parseScenarioFile(mocksText);
    if (!parsed.ok) return null;
    file = parsed.file;
  }
  const names = Object.keys(file.scenarios);
  const name = names[0] ?? "happy_path";
  const scenario = file.scenarios[name] ?? {};
  const now = scenario[key];
  const rules = now === undefined ? [] : Array.isArray(now) ? [...(now as MockResponseRule[])] : [now as MockResponseRule];
  // The plain "it worked" answer is replaced; errors and answers for certain requests stay.
  const at = rules.findIndex((r) => !r.match && !r.fault && (r.status ?? 200) < 300);
  if (at >= 0) rules[at] = { ...rules[at], ...rule, status: rules[at]!.status ?? 200 };
  else rules.push(rule);
  return `${JSON.stringify({ ...file, scenarios: { ...file.scenarios, [name]: { ...scenario, [key]: rules } } }, null, 2)}\n`;
}

/** What tells one call of a request from another: its path when it has a changing part, and what follows `?`. */
export function callMatch(call: RecordedCall, pathPattern: string): Record<string, string> {
  // A list has no single value to compare.
  const single = Object.entries(call.query).flatMap(([k, v]) => (typeof v === "string" ? [[`query.${k}`, v] as const] : []));
  return {
    ...(pathPattern.includes("{") ? { path: call.path } : {}),
    ...Object.fromEntries(single),
  };
}

/**
 * Keeps a test server's answer as mock data in `scenario` (A-52): only for calls that fit `match`,
 * or for every call when it is empty. `null` = the mocks file has errors, so it is left alone.
 */
export function withRecorded(mocksText: string, scenario: string, call: RecordedCall, match: Readonly<Record<string, string>>): string | null {
  const parsed = mocksText.trim() ? parseScenarioFile(mocksText) : null;
  if (parsed && !parsed.ok) return null;
  const file = parsed?.file ?? emptyScenarioFile();
  const now = file.scenarios[scenario]?.[call.key] ?? [];
  const old: MockResponseRule[] = Array.isArray(now) ? [...(now as MockResponseRule[])] : [now as MockResponseRule];
  const only = Object.keys(match).length > 0;
  const same = (r: MockResponseRule): boolean => JSON.stringify(Object.entries(r.match ?? {}).sort()) === JSON.stringify(Object.entries(match).sort());
  const rest = old.filter((r) => !same(r));
  const rule: MockResponseRule = only ? { match, ...call.rule } : call.rule;
  // The first rule that fits answers: the ones for certain calls go first.
  const rules = only ? [rule, ...rest] : [...rest, rule];
  return `${JSON.stringify({ ...file, scenarios: { ...file.scenarios, [scenario]: { ...file.scenarios[scenario], [call.key]: rules } } }, null, 2)}\n`;
}
