/**
 * Mistakes in the made-up servers and their data that would trip the author up later (A-73): an
 * answer the app cannot read, a case for a request that was renamed, two rows with one number.
 * Most come with a fix.
 */
import type { IrApi, IrApp, IrEndpoint } from "@gembarq/ir-types";
import type { MockScenarioFile } from "@gembarq/mock-sim";
import { tr } from "../i18n/index.js";
import { mended, misfits, putAt, type Misfit } from "./fits.js";
import { fieldsOf, fieldWords, hiddenBy, leavesGaps, madeUp, nextRow, rulesOf, takesAll, targetsOf, whenWords, withCollection, withNewRows, withRules, type Rule, type Target } from "./made-up-server.js";
import { appFolders, collectionRowType, newRowGaps, recordFiles, roleOf, usersOf, type Row, type RowType } from "./server-data.js";

/** Where a finding is, so that a press can show it. */
export type Spot =
  | { readonly kind: "case"; readonly scenario: string; readonly key: string; readonly index: number }
  | { readonly kind: "rows"; readonly name: string }
  | { readonly kind: "records"; readonly name: string }
  | { readonly kind: "folder"; readonly name: string }
  | { readonly kind: "settings" }
  | { readonly kind: "tests" };

export interface Finding {
  /** The app gets a wrong answer or none (`wrong`), or something is probably not meant so (`hint`). */
  readonly level: "wrong" | "hint";
  /** `Mes.login · Wrong badge`. */
  readonly where: string;
  readonly text: string;
  readonly spot: Spot;
  readonly fix?: { readonly label: string; readonly apply: () => MockScenarioFile };
}

/** A test of the app, as far as the servers matter to it. */
export interface TestScenario {
  readonly name: string;
  readonly scenario?: string | null;
}

/** Letters to change to get from one name to the other. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(next[j - 1]! + 1, row[j]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length]!;
}

/** The request that the cases of a missing one were probably for. */
function newNameOf(ir: IrApp, file: MockScenarioFile, key: string): string | null {
  const used = new Set(Object.values(file.scenarios).flatMap((sc) => Object.keys(sc)));
  const [api = "", request = ""] = key.split(".");
  const names = request === "*" ? ir.apis.map((a) => `${a.name}.*`) : ir.apis.flatMap(targetsOf).map((t) => t.key);
  const free = names.filter((n) => !used.has(n)).map((name) => {
    const [a = "", r = ""] = name.split(".");
    // The server was renamed, or the request was.
    return { name, far: r === request ? distance(a, api) / 4 : a === api ? distance(r.toLowerCase(), request.toLowerCase()) : 99 };
  });
  const best = free.sort((x, y) => x.far - y.far)[0];
  return best && best.far <= Math.max(2, request.length / 2) ? best.name : null;
}

/** The first misfit, and how many more there are. */
const misfitWords = (bad: readonly Misfit[]): string => (bad.length === 1 ? bad[0]!.text : bad.length === 2 ? tr("{1} One more place does not fit.", bad[0]!.text) : tr("{1} {2} more places do not fit.", bad[0]!.text, bad.length - 1));

const FIT = (): string => tr("Make it fit");

function caseFindings(ir: IrApp, file: MockScenarioFile, scenario: string, several: boolean): Finding[] {
  const out: Finding[] = [];
  const at = (key: string, i: number, r: Rule): Pick<Finding, "where" | "spot"> => ({
    where: `${several ? `${scenario} · ` : ""}${key} · ${r.name || whenWords(r)}`,
    spot: { kind: "case", scenario, key, index: i },
  });
  const put = (key: string, i: number, r: Rule | null) => () => withRules(file, scenario, key, rulesOf(file, scenario, key).flatMap((x, n) => (n !== i ? [x] : r ? [r] : [])));

  for (const api of ir.apis) {
    for (const t of [...targetsOf(api), { key: `${api.name}.*`, api: api.name, endpoint: null } satisfies Target]) {
      const rules = rulesOf(file, scenario, t.key);
      const fields = t.endpoint ? fieldsOf(ir, t).map((f) => f.toLowerCase()) : null;
      rules.forEach((r, i) => {
        if (r.off) return;
        const here = at(t.key, i, r);
        const hidden = hiddenBy(rules, i);
        if (hidden >= 0) out.push({ level: "hint", ...here, text: tr("It never has a turn: “{1}” above it takes every call.", rules[hidden]!.name || whenWords(rules[hidden]!)) });
        for (const f of Object.keys(r.match ?? {})) {
          if (!t.endpoint || !fields || sends(api, fields, f)) continue;
          const { [f]: _, ...rest } = r.match!;
          const { match: __, ...all } = r;
          out.push({
            level: "wrong",
            ...here,
            text: tr("It waits for “{1}”, which this request does not send, so it never answers.", fieldWords(f)),
            fix: { label: tr("Take the condition out"), apply: put(t.key, i, Object.keys(rest).length > 0 ? { ...all, match: rest } : all) },
          });
        }
        if (r.latency_ms && t.endpoint && t.endpoint.method !== "SSE" && !r.fault) {
          const limit = t.endpoint.timeout_ms ?? api.timeout_ms;
          if (limit && r.latency_ms >= limit) out.push({ level: "hint", ...here, text: tr("It takes {1} seconds, but the app gives up after {2}.", r.latency_ms / 1000, limit / 1000), fix: { label: tr("Answer in time"), apply: put(t.key, i, { ...r, latency_ms: Math.round(limit / 2) }) } });
        }
        if (r.fault || r.collection || (r.status ?? 200) < 200 || (r.status ?? 200) > 299) return;
        for (const e of t.endpoint ? [t.endpoint] : reachedBy(file, scenario, api)) {
          const bad = answerMisfit(ir, api, e, r);
          if (!bad) continue;
          const who = t.endpoint ? "" : `${tr("For “{1}”:", e.name)} `;
          out.push({ level: "wrong", ...here, text: `${who}${bad.text}`, ...(t.endpoint ? { fix: { label: FIT(), apply: put(t.key, i, bad.fixed) } } : {}) });
          break;
        }
      });
      // About the request, not one of its cases: there is no case with this number.
      if (t.endpoint && rules.length > 0 && leavesGaps(file, scenario, t)) {
        out.push({ level: "hint", where: `${several ? `${scenario} · ` : ""}${t.key}`, spot: { kind: "case", scenario, key: t.key, index: rules.length }, text: tr("Calls that fit none of its cases get no answer."), fix: { label: tr("Answer all the others"), apply: () => withRules(file, scenario, t.key, [...rules, madeUp(ir, t)]) } });
      }
    }
  }
  return out;
}

/** Requests that end up at the cases for every request of a server. */
const reachedBy = (file: MockScenarioFile, scenario: string, api: IrApi): readonly IrEndpoint[] => api.endpoints.filter((e) => !rulesOf(file, scenario, `${api.name}.${e.name}`).some(takesAll));

/** The request sends this field; a part of a sent field counts too (`body.order.id`). */
function sends(api: IrApi, fields: readonly string[], field: string): boolean {
  const f = field.toLowerCase();
  if (f === "path" || f === "method") return true;
  if (f.startsWith("headers.")) return fields.includes(f) || Object.keys(api.headers ?? {}).some((h) => `headers.${h.toLowerCase()}` === f);
  return fields.some((x) => x === f || f.startsWith(`${x}.`));
}

function answerMisfit(ir: IrApp, api: IrApi, e: IrEndpoint, r: Rule): { text: string; fixed: Rule } | null {
  if (e.method === "SSE") {
    const events = r.events ?? [];
    const i = events.findIndex((ev) => ev.error === undefined && misfits(ev.data ?? null, e.response, ir, api.json_case).length > 0);
    if (i < 0) return null;
    const bad = misfits(events[i]!.data ?? null, e.response, ir, api.json_case);
    return { text: tr("Message {1}: {2}", i + 1, misfitWords(bad)), fixed: { ...r, events: events.map((ev) => (ev.error !== undefined ? ev : { ...ev, data: mended(ev.data ?? null, e.response, ir, api.json_case) })) } };
  }
  const bad = misfits(r.body ?? null, e.response, ir, api.json_case);
  if (bad.length === 0) return null;
  const fixed = { ...r, body: mended(r.body ?? null, e.response, ir, api.json_case) };
  if (r.body === undefined || r.body === null) return { text: r.status === 204 ? tr("It answers without data (204), but the app needs data here.") : tr("It answers without data, but the app needs data here."), fixed: r.status === 204 ? { ...fixed, status: 200 } : fixed };
  return { text: misfitWords(bad), fixed };
}

/** Rows whose key is empty or used twice, and rows that lack what the app needs. */
function collectionFindings(ir: IrApp, file: MockScenarioFile, name: string): Finding[] {
  const c = file.collections![name]!;
  const out: Finding[] = [];
  const at = { where: tr("Rows of “{1}”", name), spot: { kind: "rows", name } } as const;
  const rows = (c.rows ?? []) as readonly Row[];
  const key = c.key ?? "id";
  const users = usersOf(ir, file, name);
  if (users.length === 0) out.push({ level: "hint", ...at, text: tr("No case answers from these rows."), fix: { label: tr("Delete the rows"), apply: () => withoutCollection(file, name) } });

  const seen = new Set<string>();
  const bad = rows.findIndex((r) => {
    const k = r[key];
    if (k === null || k === undefined || k === "" || seen.has(String(k))) return true;
    seen.add(String(k));
    return false;
  });
  if (bad >= 0) {
    const k = rows[bad]![key];
    const text = k === null || k === undefined || k === "" ? tr("Row {1} has no “{2}”, so the app cannot open, change or delete it.", bad + 1, key) : tr("Two rows have the {1} “{2}”; the app only ever reaches the first.", key, String(k));
    out.push({ level: "wrong", ...at, text, fix: { label: tr("Give each its own"), apply: () => withCollection(file, name, ownKeys(rows, key)) } });
  }

  const type = collectionRowType(ir, file, name);
  if (type) {
    const rowsBad = rowMisfits(ir, type, rows);
    if (rowsBad.length > 0) out.push({ level: "wrong", ...at, text: misfitWords(rowsBad), fix: { label: FIT(), apply: () => withCollection(file, name, mendedRows(ir, type, rows)) } });
    const gaps = Object.keys(newRowGaps(ir, file, name));
    if (gaps.length > 0) out.push({ level: "wrong", ...at, text: tr("A row that the app adds has no {1}, which it needs in the answer.", gaps.map((g) => `“${g}”`).join(", ")), fix: { label: tr("Fill them in"), apply: () => withNewRows(ir, file, name) } });
  }

  for (const { api, e } of users) {
    if (roleOf(e, c) !== null) continue;
    const t = targetsOf(api).find((x) => x.endpoint === e)!;
    // A case of its own answers before the rows are asked.
    const scenario = Object.keys(file.scenarios).find((s) => {
      const own = rulesOf(file, s, t.key);
      const first = [...own, ...rulesOf(file, s, `${api.name}.*`), ...rulesOf(file, s, "*")].find(takesAll);
      return first?.collection === name;
    });
    if (scenario === undefined) continue;
    const own = rulesOf(file, scenario, t.key);
    const k = own.some((r) => r.collection === name) ? t.key : `${api.name}.*`;
    out.push({
      level: "wrong",
      where: t.key,
      spot: { kind: "case", scenario, key: k, index: Math.max(0, rulesOf(file, scenario, k).findIndex((r) => r.collection === name)) },
      text: tr("The rows of “{1}” cannot answer it: they are at {2}.", name, c.path),
      fix: { label: tr("Make up its answer"), apply: () => withRules(file, scenario, t.key, [...own.filter((r) => r.collection !== name), madeUp(ir, t)]) },
    });
  }
  return out;
}

/** Misfits in rows; the row number stands first in each place. */
export const rowMisfits = (ir: IrApp, type: RowType, rows: readonly Row[]): readonly Misfit[] => misfits(rows, { k: "list", of: type.ty }, ir, type.jsonCase);

export const mendedRows = (ir: IrApp, type: RowType, rows: readonly Row[]): readonly Row[] => mended(rows, { k: "list", of: type.ty }, ir, type.jsonCase) as readonly Row[];

/** Rows that each have a key of their own; the first with a key keeps it. */
export function ownKeys(rows: readonly Row[], key: string): readonly Row[] {
  const seen = new Set<string>();
  const all = [...rows];
  return rows.map((r) => {
    const k = r[key];
    const text = k === null || k === undefined ? "" : String(k);
    if (text !== "" && !seen.has(text)) {
      seen.add(text);
      return r;
    }
    // Counted on from the others, so it is free.
    const keyed = all.filter((x) => x[key] !== null && x[key] !== undefined && x[key] !== "").map((x) => ({ [key]: x[key] }));
    const distinct = [...new Map(keyed.map((x) => [String(x[key]), x])).values()];
    const next = { ...r, [key]: distinct.length > 0 ? nextKey(distinct, key) : 1 };
    all.push(next);
    seen.add(String(next[key]));
    return next;
  });
}

function nextKey(rows: readonly Row[], key: string): unknown {
  const next = nextRow(rows)[key];
  const taken = new Set(rows.map((r) => String(r[key])));
  return taken.has(String(next)) ? `${String(next)}-${rows.length + 1}` : next;
}

export function withoutCollection(file: MockScenarioFile, name: string): MockScenarioFile {
  const { [name]: _, ...rest } = file.collections ?? {};
  const { collections: __, ...others } = file;
  const scenarios = Object.fromEntries(Object.entries(file.scenarios).map(([s, sc]) => [s, Object.fromEntries(Object.entries(sc).map(([k, rules]) => [k, rules.filter((r) => r.collection !== name)] as const).filter(([k, rules]) => rules.length > 0 || sc[k]!.length === 0))]));
  return { ...others, scenarios, ...(Object.keys(rest).length > 0 ? { collections: rest } : {}) };
}

function dataFindings(ir: IrApp, file: MockScenarioFile): Finding[] {
  const out: Finding[] = [];
  const stores = recordFiles(ir);
  for (const [name, rows] of Object.entries(file.records ?? {})) {
    const at = { where: tr("Records “{1}”", name), spot: { kind: "records", name } } as const;
    if (!stores.has(name)) {
      out.push({ level: "hint", ...at, text: tr("The app keeps no records with this name."), fix: { label: tr("Delete them"), apply: () => without(file, "records", name) } });
      continue;
    }
    const type = stores.get(name);
    if (!type) continue;
    // Fields that older records lack get a starting value, as on the client PC.
    const list = rows as readonly Row[];
    const bad = rowMisfits(ir, type, list).filter((m) => !(m.missing && m.at.length === 2 && m.instead === undefined));
    if (bad.length > 0) out.push({ level: "wrong", ...at, text: misfitWords(bad), fix: { label: FIT(), apply: () => ({ ...file, records: { ...file.records, [name]: bad.reduce((r, m) => putAt(r, m.at, m.better, m.instead), list as unknown) as readonly Row[] } }) } });
  }
  const folders = appFolders(ir);
  for (const name of Object.keys(file.folders ?? {})) {
    if (!folders.has(name)) out.push({ level: "hint", where: tr("Folder “{1}”", name), spot: { kind: "folder", name }, text: tr("The app does not use a folder with this name."), fix: { label: tr("Delete it"), apply: () => without(file, "folders", name) } });
  }
  for (const [key, v] of Object.entries(file.config ?? {})) {
    const at = { where: tr("Settings"), spot: { kind: "settings" } } as const;
    const c = ir.config.find((x) => x.key === key);
    if (!c) {
      out.push({ level: "hint", ...at, text: tr("The app has no setting “{1}”.", key), fix: { label: tr("Take it out"), apply: () => without(file, "config", key) } });
      continue;
    }
    const bad = misfits({ [key]: v }, { k: "record", fields: [{ name: key, wire: key, ty: c.ty }] }, ir, null);
    if (bad.length > 0) out.push({ level: "wrong", ...at, text: misfitWords(bad), fix: { label: FIT(), apply: () => ({ ...file, config: { ...file.config, [key]: mended(v, c.ty, ir, null) } }) } });
  }
  return out;
}

/** The file without one entry of `records`, `folders` or `config`; an empty part goes too. */
export function without(file: MockScenarioFile, part: "records" | "folders" | "config", name: string): MockScenarioFile {
  const rest = Object.fromEntries(Object.entries(file[part] ?? {}).filter(([k]) => k !== name));
  const others = Object.fromEntries(Object.entries(file).filter(([k]) => k !== part)) as unknown as MockScenarioFile;
  return Object.keys(rest).length > 0 ? { ...others, [part]: rest } : others;
}

/** Everything worth a look, what is wrong first and the scenario in use before the others. */
export function checkServers(ir: IrApp, file: MockScenarioFile, scenario: string, tests: readonly TestScenario[] = []): readonly Finding[] {
  const out: Finding[] = [];
  const names = Object.keys(file.scenarios);
  const known = new Set(["*", ...ir.apis.flatMap((a) => [`${a.name}.*`, ...targetsOf(a).map((t) => t.key)])]);
  const strange = new Set(names.flatMap((s) => Object.keys(file.scenarios[s]!)).filter((k) => !known.has(k)));
  for (const key of strange) {
    const to = newNameOf(ir, file, key);
    const change = (): MockScenarioFile => ({ ...file, scenarios: Object.fromEntries(names.map((s) => [s, Object.fromEntries(Object.entries(file.scenarios[s]!).flatMap(([k, v]) => (k !== key ? [[k, v]] : to ? [[to, v]] : [])))])) });
    out.push({
      level: "wrong",
      where: key,
      spot: { kind: "case", scenario: names.find((s) => file.scenarios[s]![key])!, key, index: 0 },
      text: to ? tr("The app has no request “{1}” any more. Is it “{2}” now?", key, to) : tr("The app has no request “{1}” any more.", key),
      fix: { label: to ? tr("Yes, move its cases") : tr("Delete its cases"), apply: change },
    });
  }
  for (const s of [scenario, ...names.filter((n) => n !== scenario)]) if (Object.hasOwn(file.scenarios, s)) out.push(...caseFindings(ir, file, s, names.length > 1));
  for (const name of Object.keys(file.collections ?? {})) out.push(...collectionFindings(ir, file, name));
  out.push(...dataFindings(ir, file));
  for (const t of tests) {
    if (t.scenario && !Object.hasOwn(file.scenarios, t.scenario)) out.push({ level: "wrong", where: tr("Test “{1}”", t.name), spot: { kind: "tests" }, text: tr("It runs with the scenario “{1}”, which is not there.", t.scenario) });
  }
  return [...out.filter((f) => f.level === "wrong"), ...out.filter((f) => f.level === "hint")];
}
