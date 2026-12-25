/**
 * The made-up servers of an app, as forms (A-72): what Studio does to `<app>.mocks.json` when the
 * author adds a case, a scenario or rows. Everything here takes a file and gives a new one.
 */
import type { IrApi, IrApp, IrEndpoint, IrTy } from "@gembarq/ir-types";
import type { MockCollection, MockResponseRule, MockScenarioFile } from "@gembarq/mock-sim";
import { applyJsonCase, sampleWireValue } from "@gembarq/runtime-core";
import { texts, tr } from "../i18n/index.js";
import { statusWords } from "../preview/call-detail.js";
import { sampleAnswer } from "../preview/sample-mocks.js";
import { wireOf } from "./fits.js";
import { baseType, newRowGaps, type Row, type RowType } from "./server-data.js";

export type { Row } from "./server-data.js";
export type Rule = MockResponseRule;
type Rules = readonly Rule[];

/** One request the app can make, or `null` as `endpoint` for every request of the server. */
export interface Target {
  /** Name in the file: `Api.request` or `Api.*`. */
  readonly key: string;
  readonly api: string;
  readonly endpoint: IrEndpoint | null;
}

export const targetsOf = (api: IrApi): readonly Target[] => api.endpoints.map((e) => ({ key: `${api.name}.${e.name}`, api: api.name, endpoint: e }));

/** `/orders/{id}`, for a request. */
export const pathOf = (e: IrEndpoint): string => e.path.map((s) => (s.seg === "lit" ? s.text : `{${s.name}}`)).join("");

export const fileText = (file: MockScenarioFile): string => `${JSON.stringify(file, null, 2)}\n`;

export function rulesOf(file: MockScenarioFile, scenario: string, key: string): Rules {
  const r = file.scenarios[scenario]?.[key];
  return Array.isArray(r) ? r : [];
}

/** The cases of a request; without any, the request leaves the scenario and gets made-up answers. */
export function withRules(file: MockScenarioFile, scenario: string, key: string, rules: Rules): MockScenarioFile {
  const sc = { ...file.scenarios[scenario] };
  if (rules.length > 0) sc[key] = rules;
  else delete sc[key];
  return { ...file, scenarios: { ...file.scenarios, [scenario]: sc } };
}

/** Answers every call that reaches it, so nothing below it has a turn. */
export const takesAll = (r: Rule): boolean => !r.off && !r.times && Object.keys(r.match ?? {}).length === 0;

/** Position of the case above `i` that takes every call, or `-1`. */
export function hiddenBy(rules: Rules, i: number): number {
  const at = rules.findIndex(takesAll);
  return at >= 0 && at < i ? at : -1;
}

/** Some calls of the request may fit no case and get no answer at all. */
export function leavesGaps(file: MockScenarioFile, scenario: string, target: Target): boolean {
  const all = [target.key, ...(target.endpoint ? [`${target.api}.*`] : []), "*"].flatMap((k) => [...rulesOf(file, scenario, k)]);
  return all.some((r) => !r.off) && !all.some(takesAll);
}

/** The answer Preview makes up for a request without cases. */
export const madeUp = (ir: IrApp, t: Target): Rule => (t.endpoint && t.endpoint.method !== "SSE" ? sampleAnswer(ir, t.api, t.endpoint.name) : t.endpoint ? stream(ir, t) : undefined) ?? { status: 200, body: null };

function stream(ir: IrApp, t: Target): Rule {
  const api = ir.apis.find((a) => a.name === t.api);
  return { events: [{ delay_ms: 500, data: sampleWireValue(t.endpoint!.response, ir, api?.json_case, t.endpoint!.name) }], keep_open: true };
}

/**
 * Adds a case in front, where it has a turn. A request that had no case keeps the answer Preview
 * made up for it, below the new one.
 */
export function withCase(ir: IrApp, file: MockScenarioFile, scenario: string, t: Target, rule: Rule): MockScenarioFile {
  const now = rulesOf(file, scenario, t.key);
  const inherited = t.endpoint !== null && [`${t.api}.*`, "*"].some((k) => rulesOf(file, scenario, k).some(takesAll));
  const rest = now.length > 0 || takesAll(rule) || inherited ? now : [madeUp(ir, t)];
  return withRules(file, scenario, t.key, [rule, ...rest]);
}

// --- Conditions ---

export type How = "is" | "starts" | "ends" | "contains";

/** One thing a call must have. */
export interface Condition {
  readonly field: string;
  readonly how: How;
  readonly value: string;
}

export const HOW_WORDS: Readonly<Record<How, string>> = texts("all", { is: "is", starts: "starts with", ends: "ends with", contains: "contains" });

export function conditionOf(field: string, value: string | number | boolean): Condition {
  const v = String(value);
  const inner = v.replace(/^\*|\*$/g, "");
  if (inner.includes("*") || v === "*") return { field, how: "is", value: v };
  if (v.length > 1 && v.startsWith("*") && v.endsWith("*")) return { field, how: "contains", value: inner };
  if (v.startsWith("*")) return { field, how: "ends", value: inner };
  return v.endsWith("*") ? { field, how: "starts", value: inner } : { field, how: "is", value: v };
}

/** The file's `match` for conditions; a value keeps the kind (`was`) it had, such as a number. */
export function matchOf(conditions: readonly Condition[], was: Rule["match"] = {}): Rule["match"] {
  const out: Record<string, string | number | boolean> = {};
  for (const { field, how, value } of conditions) {
    if (field === "") continue;
    const old = was[field];
    out[field] =
      how === "starts" ? `${value}*` : how === "ends" ? `*${value}` : how === "contains" ? `*${value}*`
      : old !== undefined && typeof old !== "string" && String(old) === value ? old : value;
  }
  return out;
}

/** What a condition can look at in a call, by the names the server sees. */
export function fieldsOf(ir: IrApp, t: Target): readonly string[] {
  const api = ir.apis.find((a) => a.name === t.api);
  if (!t.endpoint || !api) return ["path", "method"];
  const out: string[] = [];
  let inPath = false;
  for (const p of t.endpoint.params) {
    const wire = p.wire ?? applyJsonCase(p.name, api.json_case);
    if (p.kind === "path") inPath = true;
    else if (p.kind === "query") out.push(`query.${p.wire ?? p.name}`);
    else if (p.kind === "header") out.push(`headers.${p.wire ?? p.name}`);
    else {
      const fields = recordOf(ir, p.ty);
      if (fields) out.push(...fields.map((f) => `body.${f.wire !== f.name ? f.wire : applyJsonCase(f.name, api.json_case)}`));
      else out.push(`body.${wire}`);
    }
  }
  return inPath ? ["path", ...out] : out;
}

function recordOf(ir: IrApp, ty: IrTy): Extract<IrTy, { k: "record" }>["fields"] | null {
  if (ty.k === "opt") return recordOf(ir, ty.of);
  if (ty.k === "type_ref") return ir.types[ty.id] ? recordOf(ir, ir.types[ty.id]!.ty) : null;
  return ty.k === "record" ? ty.fields : null;
}

function listOf(ir: IrApp, ty: IrTy): IrTy | null {
  if (ty.k === "opt") return listOf(ir, ty.of);
  if (ty.k === "type_ref") return ir.types[ty.id] ? listOf(ir, ir.types[ty.id]!.ty) : null;
  return ty.k === "list" ? ty.of : null;
}

/** `serial` for `body.serial`; `address` for the path. */
export function fieldWords(field: string): string {
  if (field === "path") return tr("the address");
  if (field === "method") return tr("the method");
  return field.replace(/^(body|query|headers)\./, "");
}

/** When a case answers, in a line. */
export function whenWords(r: Rule): string {
  const parts = Object.entries(r.match ?? {}).map(([f, v]) => {
    const c = conditionOf(f, v);
    return tr("{1} {2} “{3}”", fieldWords(f), tr(HOW_WORDS[c.how]), c.value);
  });
  const when = parts.length > 0 ? tr("When {1}", parts.join(tr(" and "))) : tr("Every call");
  return r.times ? (r.times === 1 ? tr("{1}, only once", when) : tr("{1}, only {2} times", when, r.times)) : when;
}

const FAULT_WORDS: Readonly<Record<NonNullable<Rule["fault"]>, string>> = texts("all", {
  timeout: "No answer in time",
  network: "No connection",
  denied: "The client PC does not allow it",
});

/** What a case answers, in a few words. */
export function answerWords(r: Rule): string {
  if (r.fault) return tr(FAULT_WORDS[r.fault]);
  if (r.collection) return tr("Rows of “{1}”, changes are kept", r.collection);
  if (r.events) return r.events.length === 1 ? tr("1 message") : tr("{1} messages", r.events.length);
  const status = r.status ?? 200;
  const rows = status < 300 ? rowsIn(r.body) : null;
  const words = `${status} ${statusWords(status)}`;
  return rows ? tr("{1}, {2} rows", words, rows.rows.length) : words;
}

/** Good, a refusal, or no answer: the colour of a case. */
export const toneOf = (r: Rule): "ok" | "no" | "none" => (r.fault ? "none" : (r.status ?? 200) >= 400 ? "no" : "ok");

// --- Rows ---

const isRow = (v: unknown): v is Row => typeof v === "object" && v !== null && !Array.isArray(v);
const areRows = (v: unknown): v is readonly Row[] => Array.isArray(v) && v.length > 0 && v.every(isRow);

/** The rows in an answer that is a list, or has one in it; `at` is the list's field. */
export function rowsIn(body: unknown): { readonly rows: readonly Row[]; readonly at: string | null } | null {
  if (areRows(body)) return { rows: body, at: null };
  if (!isRow(body)) return null;
  const found = Object.entries(body).filter(([, v]) => areRows(v));
  return found.length === 1 ? { rows: found[0]![1] as readonly Row[], at: found[0]![0] } : null;
}

export const withRowsIn = (body: unknown, at: string | null, rows: readonly Row[]): unknown => (at === null ? rows : { ...(body as Row), [at]: rows });

export const columnsOf = (rows: readonly Row[]): readonly string[] => [...new Set(rows.flatMap((r) => Object.keys(r)))];

/** What stands in a cell. Empty is "nothing" (`null`); lists and records are JSON. */
export const cellText = (v: unknown): string => (v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v));

/** The value for a typed text, of the kind that column has. */
export function cellValue(text: string, was: unknown, column: readonly unknown[]): unknown {
  const like = was ?? column.find((v) => v !== null && v !== undefined);
  if (text === "") return typeof like === "string" && !column.includes(null) ? "" : null;
  if (typeof like === "number") return text.trim() !== "" && Number.isFinite(Number(text)) ? Number(text) : text;
  if (typeof like === "boolean") return text === "true" ? true : text === "false" ? false : text;
  if (typeof like === "object" && like !== null) {
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return text;
    }
  }
  return text;
}

/** The list of rows in an answer of this request, also when it is empty, with the type of a row (A-73). */
export function answerRows(ir: IrApp, t: Target, body: unknown): { readonly rows: readonly Row[]; readonly at: string | null; readonly type: RowType | null } | null {
  const api = ir.apis.find((a) => a.name === t.api);
  const found = rowsIn(body);
  if (!api || !t.endpoint) return found && { ...found, type: null };
  const typeOf = (list: IrTy | null): RowType | null => (list && recordOf(ir, list) ? { ty: baseType(list, ir), jsonCase: api.json_case } : null);
  const places = [{ at: null as string | null, type: typeOf(listOf(ir, t.endpoint.response)) }, ...(recordOf(ir, t.endpoint.response) ?? []).map((f) => ({ at: wireOf(f, api.json_case) as string | null, type: typeOf(listOf(ir, f.ty)) }))].filter((p) => p.type !== null);
  if (found) return { ...found, type: places.find((p) => p.at === found.at)?.type ?? null };
  const only = places.length === 1 ? places[0]! : null;
  const list = only && (only.at === null ? body : isRow(body) ? body[only.at] : null);
  return only && Array.isArray(list) && list.length === 0 ? { rows: [], ...only } : null;
}

/** One more row like the last: numbers at the end of a text go up. */
export function nextRow(rows: readonly Row[]): Row {
  const last = rows.at(-1) ?? {};
  const up = (v: unknown, k: string): unknown => {
    const m = typeof v === "string" && !/^\d{4}-\d\d-\d\dT/.test(v) ? /^(.*?)(\d+)$/.exec(v) : null;
    const taken = new Set(rows.map((r) => r[k]));
    // Only what tells rows apart counts on.
    if (rows.length > 1 && taken.size < rows.length) return v;
    if (typeof v === "number" && Number.isInteger(v)) {
      let n = v + 1;
      while (taken.has(n)) n++;
      return n;
    }
    if (!m) return v;
    for (let n = Number(m[2]) + 1; ; n++) {
      const text = `${m[1]}${String(n).padStart(m[2]!.length, "0")}`;
      if (!taken.has(text)) return text;
    }
  };
  return Object.fromEntries(Object.entries(last).map(([k, v]) => [k, up(v, k)]));
}

/** The answer with this many rows, made from the request's type. */
function manyRows(ir: IrApp, t: Target, body: unknown, count: number): unknown {
  const api = ir.apis.find((a) => a.name === t.api);
  const made = rowsIn(body);
  if (!api || !t.endpoint || !made) return body;
  const wrapped = made.at === null ? t.endpoint.response : recordOf(ir, t.endpoint.response)?.find((f) => (f.wire !== f.name ? f.wire : applyJsonCase(f.name, api.json_case)) === made.at)?.ty;
  const item = wrapped ? listOf(ir, wrapped) : null;
  if (!item) return body;
  return withRowsIn(body, made.at, Array.from({ length: count }, (_, i) => sampleWireValue(item, ir, api.json_case, t.endpoint!.name, i + 1) as Row));
}

// --- Ready-made cases ---

export interface ReadyCase {
  readonly id: string;
  readonly label: string;
  readonly help: string;
  readonly rule: Rule;
}

/** Problems and answers worth trying, for one request. */
export function readyCases(ir: IrApp, t: Target): readonly ReadyCase[] {
  const good = madeUp(ir, t);
  const list = rowsIn(good.body);
  const changes = t.endpoint !== null && !["GET", "SSE"].includes(t.endpoint.method);
  const no = (status: number, text: string): Rule => ({ status, body: { message: text } });
  return [
    { id: "ok", label: tr("Another good answer"), help: tr("For certain calls, or all of them"), rule: good },
    ...(list ? [
      { id: "empty", label: tr("An empty list"), help: tr("Nothing was found"), rule: { name: tr("An empty list"), status: 200, body: withRowsIn(good.body, list.at, []) } },
      { id: "many", label: tr("A long list"), help: tr("60 rows: does it scroll and stay quick?"), rule: { name: tr("A long list"), status: 200, body: manyRows(ir, t, good.body, 60) } },
    ] : []),
    { id: "timeout", label: tr("No answer in time"), help: tr("The server is too slow for the app"), rule: { fault: "timeout" } },
    { id: "network", label: tr("No connection"), help: tr("The server is off, or the cable is out"), rule: { fault: "network" } },
    { id: "twice", label: tr("Fails twice, then works"), help: tr("Shows if the app tries again"), rule: { name: tr("Fails twice, then works"), ...no(503, "The server is busy. Try again."), times: 2 } },
    { id: "401", label: tr("401 Not signed in"), help: tr("The sign-in ended"), rule: no(401, "Please sign in again") },
    { id: "403", label: tr("403 Not allowed"), help: tr("This person may not do that"), rule: no(403, "You may not do this") },
    { id: "404", label: tr("404 Not found"), help: tr("The number does not exist"), rule: no(404, "There is nothing with this number") },
    ...(changes ? [
      { id: "409", label: tr("409 Already there"), help: tr("It was sent before"), rule: no(409, "This was already recorded") },
      { id: "422", label: tr("422 Wrong data"), help: tr("The server does not take the values"), rule: no(422, "A value is not correct") },
    ] : []),
    { id: "429", label: tr("429 Too many requests"), help: tr("The app asks too often"), rule: no(429, "Too many requests. Wait a moment.") },
    { id: "500", label: tr("500 Server problem"), help: tr("The server has a fault"), rule: no(500, "Something went wrong in the server") },
  ];
}

/** The request opens a stream of messages. */
export const isStream = (t: Target): boolean => t.endpoint?.method === "SSE";

// --- Scenarios ---

export const READY_SCENARIOS = ["down", "slow", "login", "flaky", "copy"] as const;
export type ReadyScenario = (typeof READY_SCENARIOS)[number];
export const SCENARIO_WORDS: Readonly<Record<ReadyScenario, { readonly label: string; readonly help: string; readonly name: string }>> = texts(["label", "help"], {
  down: { name: "server_down", label: "Server is off", help: "No request gets an answer" },
  slow: { name: "slow_server", label: "Server is slow", help: "The same answers, 3 seconds later" },
  login: { name: "not_signed_in", label: "Not signed in", help: "The server refuses everything (401)" },
  flaky: { name: "fails_at_first", label: "Fails at first", help: "Each request fails once, then works" },
  copy: { name: "copy", label: "A copy of this one", help: "To change a few answers in it" },
});

/** A name that is free in the file. */
export function freeName(taken: readonly string[], name: string): string {
  let out = name;
  for (let n = 2; taken.includes(out); n++) out = `${name}_${n}`;
  return out;
}

/** Adds a ready-made scenario next to `from`; gives its name too. */
export function withScenario(ir: IrApp, file: MockScenarioFile, from: string, kind: ReadyScenario): { readonly file: MockScenarioFile; readonly name: string } {
  const base = file.scenarios[from] ?? {};
  const name = freeName(Object.keys(file.scenarios), kind === "copy" ? `${from}_copy` : SCENARIO_WORDS[kind].name);
  const all = (rule: Rule): Record<string, Rules> => Object.fromEntries(ir.apis.map((a) => [`${a.name}.*`, [rule]]));
  // Every request with its cases, the made-up answer where it has none.
  const full = (): Record<string, Rules> => {
    const out: Record<string, Rules> = { ...base };
    const covered = (api: string): boolean => [`${api}.*`, "*"].some((k) => (base[k] ?? []).some(takesAll));
    for (const a of ir.apis) for (const t of targetsOf(a)) if (!out[t.key] && !covered(a.name)) out[t.key] = [madeUp(ir, t)];
    return out;
  };
  const made: Record<string, Rules> =
    kind === "down" ? all({ fault: "network" })
    : kind === "login" ? all({ status: 401, body: { message: "Please sign in again" } })
    : kind === "slow" ? Object.fromEntries(Object.entries(full()).map(([k, rs]) => [k, rs.map((r) => ({ ...r, latency_ms: (r.latency_ms ?? 0) + 3000 }))]))
    : kind === "flaky" ? Object.fromEntries(Object.entries(full()).map(([k, rs]) => [k, rs.some((r) => r.events) ? rs : [{ status: 503, body: { message: "The server is busy. Try again." }, times: 1 }, ...rs]]))
    : { ...base };
  return { file: { ...file, scenarios: { ...file.scenarios, [name]: made } }, name };
}

/** A new name for a scenario, in its place; `null` if the name is empty or taken. */
export function renamed(file: MockScenarioFile, from: string, to: string): MockScenarioFile | null {
  const name = to.trim();
  if (name === "" || (name !== from && Object.hasOwn(file.scenarios, name))) return null;
  return { ...file, scenarios: Object.fromEntries(Object.entries(file.scenarios).map(([k, v]) => [k === from ? name : k, v])) };
}

export function withoutScenario(file: MockScenarioFile, name: string): MockScenarioFile {
  return { ...file, scenarios: Object.fromEntries(Object.entries(file.scenarios).filter(([k]) => k !== name)) };
}

// --- A server that keeps what the app changes ---

export interface Resource {
  readonly name: string;
  readonly spec: MockCollection;
  /** The requests it answers. */
  readonly keys: readonly string[];
}

/** Requests that look like a normal REST resource: a list, and what reads or changes its rows. */
export function resourcesOf(ir: IrApp, file: MockScenarioFile, scenario: string): readonly Resource[] {
  const out: Resource[] = [];
  for (const api of ir.apis) {
    for (const e of api.endpoints) {
      const base = pathOf(e).replace(/\/$/, "");
      if (e.method !== "GET" || base === "" || base.includes("{")) continue;
      const t: Target = { key: `${api.name}.${e.name}`, api: api.name, endpoint: e };
      const own = rulesOf(file, scenario, t.key).find((r) => rowsIn(r.body) !== null && (r.status ?? 200) < 300)?.body;
      const body = own ?? madeUp(ir, t).body;
      const found = rowsIn(body);
      if (!found) continue;
      const mates = api.endpoints.filter((x) => x !== e && x.method !== "SSE" && x.path.length <= 2 && (pathOf(x).replace(/\/$/, "") === base || new RegExp(`^${base.replace(/[.*+?^$()|[\]\\]/g, "\\$&")}/\\{[^/]+\\}$`).test(pathOf(x))));
      if (mates.length === 0) continue;
      const cols = columnsOf(found.rows);
      const param = mates.flatMap((x) => x.path).find((s) => s.seg === "param");
      const wanted = param?.seg === "param" ? [param.name, applyJsonCase(param.name, api.json_case)] : [];
      const key = [...wanted, "id"].find((k) => cols.includes(k)) ?? cols[0]!;
      const answer = found.at === null ? undefined : Object.fromEntries(Object.entries(body as Row).map(([k, v]) => [k, k === found.at ? "$rows" : typeof v === "number" && /total|count/i.test(k) ? "$total" : v]));
      out.push({
        name: base.split("/").at(-1) || e.name,
        spec: { path: base, key, rows: found.rows, ...(answer ? { answer } : {}) },
        keys: [e, ...mates].map((x) => `${api.name}.${x.name}`),
      });
    }
  }
  return out.filter((r) => !r.keys.every((k) => servedByRows(file, scenario, k)));
}

/** A row collection answers the request already. */
const servedByRows = (file: MockScenarioFile, scenario: string, key: string): boolean => [key, `${key.split(".")[0]}.*`, "*"].some((k) => rulesOf(file, scenario, k).some((r) => r.collection));

/** Lets the rows answer: good answers make way, cases for certain calls and problems stay in front. */
export function withResource(ir: IrApp, file: MockScenarioFile, scenario: string, r: Resource): MockScenarioFile {
  const name = freeName(Object.keys(file.collections ?? {}), r.name);
  let next: MockScenarioFile = { ...file, collections: { ...file.collections, [name]: r.spec } };
  for (const key of r.keys) {
    const stay = rulesOf(file, scenario, key).filter((x) => !takesAll(x) && ((x.status ?? 200) >= 400 || x.fault));
    next = withRules(next, scenario, key, [...stay, { collection: name }]);
  }
  return withNewRows(ir, next, name);
}

/** Gives new rows what the app needs in them and does not send itself (A-73). */
export function withNewRows(ir: IrApp, file: MockScenarioFile, name: string): MockScenarioFile {
  const c = file.collections?.[name];
  const gaps = newRowGaps(ir, file, name);
  return c && Object.keys(gaps).length > 0 ? { ...file, collections: { ...file.collections, [name]: { ...c, new: { ...c.new, ...gaps } } } } : file;
}

export function withCollection(file: MockScenarioFile, name: string, rows: readonly Row[]): MockScenarioFile {
  const c = file.collections?.[name];
  return c ? { ...file, collections: { ...file.collections, [name]: { ...c, rows } } } : file;
}

/** The statuses a server commonly answers with, for the picker. */
export const COMMON_STATUSES = [200, 201, 202, 204, 400, 401, 403, 404, 409, 412, 422, 429, 500, 502, 503, 504] as const;

