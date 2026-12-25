import { jsonProblem, type JsonProblem } from "./json-text.js";
import type { MockResponseRule, MockScenarioFile } from "./types.js";

/** Result of {@link parseScenarioFile}. */
export type ParsedScenarioFile =
  | { readonly ok: true; readonly file: MockScenarioFile }
  | {
      readonly ok: false;
      /** Each mistake with its place, `scenarios.normal["Mes.scan"][0].status: …`. */
      readonly errors: readonly string[];
      /** The same, place and words apart. */
      readonly mistakes: readonly FileMistake[];
    };

/** What is wrong with a scenario file, and where (A-73). */
export interface FileMistake {
  /** Names and numbers that lead there: `["scenarios", "normal", "Mes.scan", 0, "status"]`. */
  readonly at: readonly (string | number)[];
  readonly text: string;
  /** For a text that is not JSON: the place in it. */
  readonly json?: JsonProblem;
}

const RULE_KEYS = new Set([
  "match",
  "status",
  "latency_ms",
  "headers",
  "body",
  "fault",
  "fault_message",
  "events",
  "keep_open",
  "collection",
  "name",
  "off",
  "times",
]);
const FAULTS = new Set(["timeout", "network", "denied"]);
const ENDPOINT_KEY = /^(\*|[A-Za-z_][A-Za-z0-9_]*\.(\*|[A-Za-z_][A-Za-z0-9_]*))$/;

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function isMs(v: unknown): boolean {
  return typeof v === "number" && Number.isInteger(v) && v >= 0;
}

type Place = FileMistake["at"];
type Say = (at: Place, text: string) => void;

const UNKNOWN = "is not a field that can stand here";

function checkRule(rule: unknown, at: Place, say: Say): void {
  if (!isObject(rule)) return say(at, "a case must be a record { … }");
  for (const k of Object.keys(rule)) if (!RULE_KEYS.has(k)) say([...at, k], UNKNOWN);
  const r = rule as MockResponseRule & Record<string, unknown>;
  const check = (k: keyof MockResponseRule, ok: boolean, text: string): void => {
    if (r[k] !== undefined && !ok) say([...at, k], text);
  };
  check("status", Number.isInteger(r.status) && r.status! >= 100 && r.status! <= 599, "must be a status from 100 to 599");
  check("latency_ms", isMs(r.latency_ms), "must be a whole number of milliseconds");
  check("times", Number.isInteger(r.times) && r.times! >= 1, "must be a whole number from 1");
  check("name", typeof r.name === "string", "must be a text");
  check("off", typeof r.off === "boolean", "must be true or false");
  check("keep_open", typeof r.keep_open === "boolean", "must be true or false");
  check("fault_message", typeof r.fault_message === "string", "must be a text");
  check("fault", FAULTS.has(r.fault as string), 'must be "timeout", "network" or "denied"');
  check("collection", typeof r.collection === "string", "must be the name of a collection");
  check("match", isObject(r.match), "must be a record { … }");
  if (isObject(r.match)) {
    for (const [k, v] of Object.entries(r.match)) if (!["string", "number", "boolean"].includes(typeof v)) say([...at, "match", k], "must be a text, a number, true or false");
  }
  check("headers", isObject(r.headers) && Object.values(r.headers).every((v) => typeof v === "string"), "must give each header a text");
  check("events", Array.isArray(r.events), "must be a list [ … ]");
  if (!Array.isArray(r.events)) return;
  r.events.forEach((e: unknown, i) => {
    const here = [...at, "events", i];
    if (!isObject(e)) return say(here, "must be a record { … }");
    if (e.delay_ms !== undefined && !isMs(e.delay_ms)) say([...here, "delay_ms"], "must be a whole number of milliseconds");
    if (e.error !== undefined && typeof e.error !== "string") say([...here, "error"], "must be a text");
  });
}

const PARTS = new Set(["scenarios", "files", "config", "records", "folders", "collections"]);

/** Checks a decoded `<app>.mocks.json` against the format of RFC-001 §8.5. */
export function scenarioFileMistakes(json: unknown): FileMistake[] {
  const out: FileMistake[] = [];
  const say: Say = (at, text) => void out.push({ at, text });
  if (!isObject(json)) return [{ at: [], text: "the file must be a record { … }" }];
  for (const k of Object.keys(json)) if (!PARTS.has(k)) say([k], UNKNOWN);
  const { scenarios, collections } = json;
  if (!isObject(scenarios)) say(["scenarios"], "must be a record of scenarios, each with a name");
  else {
    if (Object.keys(scenarios).length === 0) say(["scenarios"], "needs at least one scenario");
    for (const [name, sc] of Object.entries(scenarios)) {
      if (!isObject(sc)) {
        say(["scenarios", name], "must give requests their cases");
        continue;
      }
      for (const [key, rules] of Object.entries(sc)) {
        const at = ["scenarios", name, key];
        if (!ENDPOINT_KEY.test(key)) say(at, 'the name must be "Server.request", "Server.*" or "*"');
        if (!Array.isArray(rules)) say(at, "must be a list [ … ] of cases");
        else rules.forEach((r: unknown, i) => {
          checkRule(r, [...at, i], say);
          const used = isObject(r) ? r["collection"] : undefined;
          if (typeof used === "string" && !(isObject(collections) && Object.hasOwn(collections, used))) say([...at, i, "collection"], `there is no collection “${used}”`);
        });
      }
    }
  }
  if (json.files !== undefined && !(isObject(json.files) && Object.values(json.files).every((v) => typeof v === "string"))) say(["files"], "must give each file its text");
  if (json.config !== undefined && !isObject(json.config)) say(["config"], "must be a record { … }");
  if (json.records !== undefined && !(isObject(json.records) && Object.values(json.records).every((v) => Array.isArray(v)))) say(["records"], "must give each record file a list of rows");
  if (json.folders !== undefined && !(isObject(json.folders) && Object.values(json.folders).every((f) => isObject(f) && Object.values(f).every((v) => typeof v === "string")))) {
    say(["folders"], "must give each folder its files, each with its text");
  }
  if (collections !== undefined) {
    if (!isObject(collections)) say(["collections"], "must be a record of collections, each with a name");
    else for (const [name, c] of Object.entries(collections)) checkCollection(c, ["collections", name], say);
  }
  return out;
}

function checkCollection(c: unknown, at: Place, say: Say): void {
  if (!isObject(c)) return say(at, "must be a record { … }");
  for (const k of Object.keys(c)) if (!["path", "key", "rows", "new", "answer"].includes(k)) say([...at, k], UNKNOWN);
  if (typeof c.path !== "string" || !c.path.startsWith("/")) say([...at, "path"], "must start with /");
  if (c.key !== undefined && typeof c.key !== "string") say([...at, "key"], "must be the name of a field");
  if (c.rows !== undefined && !(Array.isArray(c.rows) && c.rows.every(isObject))) say([...at, "rows"], "must be a list of records");
  for (const k of ["new", "answer"] as const) if (c[k] !== undefined && !isObject(c[k])) say([...at, k], "must be a record { … }");
}

/** `scenarios.normal["Mes.scan"][0].status`. */
export function placeText(at: Place): string {
  return at.map((p, i) => (typeof p === "number" ? `[${p}]` : /^[A-Za-z_$][\w$]*$/.test(p) ? `${i > 0 ? "." : ""}${p}` : `["${p}"]`)).join("");
}

/** The mistakes as one line each. */
export function validateScenarioFile(json: unknown): string[] {
  return scenarioFileMistakes(json).map((m) => (m.at.length > 0 ? `${placeText(m.at)}: ${m.text}` : m.text));
}

/** Parses and validates the text of `<app>.mocks.json`. */
export function parseScenarioFile(text: string): ParsedScenarioFile {
  const json = jsonProblem(text);
  if (json) return { ok: false, errors: [`line ${json.line}: ${json.text}`], mistakes: [{ at: [], text: json.text, json }] };
  const file = JSON.parse(text) as unknown;
  const mistakes = scenarioFileMistakes(file);
  return mistakes.length > 0 ? { ok: false, errors: validateScenarioFile(file), mistakes } : { ok: true, file: file as MockScenarioFile };
}

/** A starting `<app>.mocks.json`: one `happy_path` scenario with a rule per `Api.endpoint`. */
export function emptyScenarioFile(rules: Readonly<Record<string, MockResponseRule>> = {}): MockScenarioFile {
  return { scenarios: { happy_path: Object.fromEntries(Object.entries(rules).map(([k, r]) => [k, [r]])) } };
}

/** Companion file name: `line.gembarq` → `line.mocks.json`. */
export function mocksFileName(sourceName: string): string {
  return `${sourceName.replace(/\.gembarq$/i, "")}.mocks.json`;
}
