import type { MockResponseRule, MockScenarioFile } from "./types.js";

/** Result of {@link parseScenarioFile}. */
export type ParsedScenarioFile =
  | { readonly ok: true; readonly file: MockScenarioFile }
  | { readonly ok: false; readonly errors: readonly string[] };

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

function checkRule(rule: unknown, at: string, errors: string[]): void {
  if (!isObject(rule)) {
    errors.push(`${at}: a rule must be an object`);
    return;
  }
  for (const k of Object.keys(rule)) {
    if (!RULE_KEYS.has(k)) errors.push(`${at}: unknown field "${k}"`);
  }
  const r = rule as MockResponseRule & Record<string, unknown>;
  if (r.status !== undefined && !(Number.isInteger(r.status) && r.status >= 100 && r.status <= 599)) {
    errors.push(`${at}.status: must be an HTTP status (100–599)`);
  }
  if (r.latency_ms !== undefined && !isMs(r.latency_ms)) {
    errors.push(`${at}.latency_ms: must be a whole number of milliseconds`);
  }
  if (r.times !== undefined && !(Number.isInteger(r.times) && r.times >= 1)) {
    errors.push(`${at}.times: must be a whole number from 1`);
  }
  if (r.name !== undefined && typeof r.name !== "string") errors.push(`${at}.name: must be a text`);
  if (r.off !== undefined && typeof r.off !== "boolean") errors.push(`${at}.off: must be true or false`);
  if (r.fault !== undefined && !FAULTS.has(r.fault)) {
    errors.push(`${at}.fault: must be "timeout", "network" or "denied"`);
  }
  if (r.match !== undefined) {
    if (!isObject(r.match)) {
      errors.push(`${at}.match: must be an object`);
    } else {
      for (const [k, v] of Object.entries(r.match)) {
        if (!["string", "number", "boolean"].includes(typeof v)) {
          errors.push(`${at}.match["${k}"]: must be a string, number or boolean`);
        }
      }
    }
  }
  if (r.headers !== undefined) {
    if (!isObject(r.headers) || Object.values(r.headers).some((v) => typeof v !== "string")) {
      errors.push(`${at}.headers: must map names to strings`);
    }
  }
  if (r.events !== undefined) {
    if (!Array.isArray(r.events)) {
      errors.push(`${at}.events: must be a list`);
    } else {
      r.events.forEach((e: unknown, i) => {
        if (!isObject(e)) errors.push(`${at}.events[${i}]: must be an object`);
        else if (e.delay_ms !== undefined && !isMs(e.delay_ms)) {
          errors.push(`${at}.events[${i}].delay_ms: must be a whole number of milliseconds`);
        } else if (e.error !== undefined && typeof e.error !== "string") {
          errors.push(`${at}.events[${i}].error: must be a string`);
        }
      });
    }
  }
}

/** Checks a decoded `<app>.mocks.json` against the format of RFC-001 §8.5. */
export function validateScenarioFile(json: unknown): string[] {
  const errors: string[] = [];
  if (!isObject(json)) return ["the file must be a JSON object"];
  for (const k of Object.keys(json)) {
    if (!["scenarios", "files", "config", "records", "folders", "collections"].includes(k)) errors.push(`unknown top-level field "${k}"`);
  }
  if (!isObject(json.scenarios)) {
    errors.push(`"scenarios" must be an object of named scenarios`);
  } else {
    if (Object.keys(json.scenarios).length === 0) errors.push(`"scenarios" is empty`);
    for (const [name, sc] of Object.entries(json.scenarios)) {
      if (!isObject(sc)) {
        errors.push(`scenarios.${name}: must map "Api.endpoint" to a list of rules`);
        continue;
      }
      for (const [key, rules] of Object.entries(sc)) {
        const at = `scenarios.${name}["${key}"]`;
        if (!ENDPOINT_KEY.test(key)) errors.push(`${at}: key must be "Api.endpoint", "Api.*" or "*"`);
        if (!Array.isArray(rules)) errors.push(`${at}: must be a list of rules`);
        else rules.forEach((r, i) => checkRule(r, `${at}[${i}]`, errors));
      }
    }
  }
  if (json.files !== undefined) {
    if (!isObject(json.files) || Object.values(json.files).some((v) => typeof v !== "string")) {
      errors.push(`"files" must map file names to their text`);
    }
  }
  if (json.config !== undefined && !isObject(json.config)) errors.push(`"config" must be an object`);
  if (json.records !== undefined) {
    if (!isObject(json.records) || Object.values(json.records).some((v) => !Array.isArray(v))) {
      errors.push(`"records" must map record file names to lists of rows`);
    }
  }
  if (json.folders !== undefined) {
    const ok = isObject(json.folders) && Object.values(json.folders).every((f) => isObject(f) && Object.values(f).every((v) => typeof v === "string"));
    if (!ok) errors.push(`"folders" must map folder names to their files, each with its text`);
  }
  const collections = json.collections;
  if (collections !== undefined) {
    if (!isObject(collections)) errors.push(`"collections" must map names to collections`);
    else for (const [name, c] of Object.entries(collections)) checkCollection(c, `collections.${name}`, errors);
  }
  if (isObject(json.scenarios)) {
    for (const [name, sc] of Object.entries(json.scenarios)) {
      if (!isObject(sc)) continue;
      for (const [key, rules] of Object.entries(sc)) {
        for (const r of Array.isArray(rules) ? rules : []) {
          const used = isObject(r) ? r.collection : undefined;
          if (used !== undefined && !(typeof used === "string" && isObject(collections) && used in collections)) {
            errors.push(`scenarios.${name}["${key}"]: there is no collection ${JSON.stringify(used)}`);
          }
        }
      }
    }
  }
  return errors;
}

function checkCollection(c: unknown, at: string, errors: string[]): void {
  if (!isObject(c)) {
    errors.push(`${at}: must be an object`);
    return;
  }
  for (const k of Object.keys(c)) {
    if (!["path", "key", "rows", "new", "answer"].includes(k)) errors.push(`${at}: unknown field "${k}"`);
  }
  if (typeof c.path !== "string" || !c.path.startsWith("/")) errors.push(`${at}.path: must start with /`);
  if (c.key !== undefined && typeof c.key !== "string") errors.push(`${at}.key: must be the name of a field`);
  if (c.rows !== undefined && !(Array.isArray(c.rows) && c.rows.every(isObject))) errors.push(`${at}.rows: must be a list of objects`);
  for (const k of ["new", "answer"] as const) {
    if (c[k] !== undefined && !isObject(c[k])) errors.push(`${at}.${k}: must be an object`);
  }
}

/** Parses and validates the text of `<app>.mocks.json`. */
export function parseScenarioFile(text: string): ParsedScenarioFile {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch (e) {
    return { ok: false, errors: [`not valid JSON: ${(e as Error).message}`] };
  }
  const errors = validateScenarioFile(json);
  return errors.length > 0 ? { ok: false, errors } : { ok: true, file: json as MockScenarioFile };
}

/** A starting `<app>.mocks.json`: one `happy_path` scenario with a rule per `Api.endpoint`. */
export function emptyScenarioFile(rules: Readonly<Record<string, MockResponseRule>> = {}): MockScenarioFile {
  return { scenarios: { happy_path: Object.fromEntries(Object.entries(rules).map(([k, r]) => [k, [r]])) } };
}

/** Companion file name: `line.gembarq` → `line.mocks.json`. */
export function mocksFileName(sourceName: string): string {
  return `${sourceName.replace(/\.gembarq$/i, "")}.mocks.json`;
}
