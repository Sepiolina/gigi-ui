import type { HttpRequestSpec } from "@gembarq/host-bridge";
import type { MockCollection, MockResponseRule } from "./types.js";

type Row = Record<string, unknown>;

/** Names servers commonly use for paging and searching, in `?…`. */
const PAGE = ["page", "page[number]"];
const SIZE = ["page_size", "pageSize", "per_page", "perPage", "limit", "size", "page[size]"];
const SKIP = ["offset", "skip"];
const SEARCH = ["q", "search", "query"];
const SORT = ["sort", "sort_by", "order_by"];

const CHANGED = "Somebody else changed this in the meantime";

/**
 * A made-up REST resource for Preview (A-64): rows that can be listed, read, added, changed and
 * deleted, so what the app saves is there when it asks again. `GET path` filters by field, searches,
 * sorts and pages the way most servers do; a `version` field goes up with each change and is
 * compared with `If-Match`.
 */
export class MemoryCollection {
  private rows: Row[];
  private readonly key: string;

  constructor(
    private readonly name: string,
    private readonly spec: MockCollection,
    private readonly now: () => number = Date.now,
  ) {
    this.key = spec.key ?? "id";
    this.rows = structuredClone(spec.rows ?? []) as Row[];
  }

  /** The answer to a call. */
  answer(req: HttpRequestSpec): MockResponseRule {
    const base = this.spec.path.replace(/\/$/, "");
    const rest = req.path === base || req.path === `${base}/` ? "" : req.path.startsWith(`${base}/`) ? req.path.slice(base.length + 1) : null;
    const sent = (req.body.kind === "json" ? req.body.value : req.body.kind === "form" ? req.body.fields : {}) as Row;
    if (rest === "") {
      if (req.method === "GET") return this.list(req);
      if (req.method === "POST") return this.add(sent);
      return no(405, `${req.method} does not work on ${base}`);
    }
    if (rest === null || rest.includes("/")) return no(404, `The collection "${this.name}" does not answer ${req.path}`);
    const id = decodeURIComponent(rest);
    const at = this.rows.findIndex((r) => String(r[this.key]) === id);
    const row = this.rows[at];
    if (!row) return no(404, `There is no ${id}`);
    if (req.method === "GET") return { status: 200, body: { ...row } };
    const wants = Object.entries(req.headers).find(([k]) => k.toLowerCase() === "if-match")?.[1].replace(/^(W\/)?"(.*)"$/, "$2");
    if (wants !== undefined && wants !== "*" && "version" in row && wants !== String(row["version"])) return no(412, CHANGED);
    if (req.method === "DELETE") {
      this.rows.splice(at, 1);
      return { status: 204 };
    }
    if (req.method !== "PATCH" && req.method !== "PUT") return no(405, `${req.method} does not work on ${req.path}`);
    const next: Row = { ...row, ...sent, [this.key]: row[this.key] };
    if (typeof row["version"] === "number") next["version"] = row["version"] + 1;
    this.rows[at] = next;
    return { status: 200, body: { ...next } };
  }

  private add(sent: Row): MockResponseRule {
    const given = sent[this.key];
    if (given !== undefined && given !== null && this.rows.some((r) => String(r[this.key]) === String(given))) return no(409, `${String(given)} is already there`);
    const now = new Date(this.now()).toISOString();
    const fresh = Object.fromEntries(Object.entries(this.spec.new ?? {}).map(([k, v]) => [k, v === "$now" ? now : v]));
    const row: Row = { ...fresh, ...sent, [this.key]: given ?? this.nextKey() };
    this.rows.unshift(row);
    return { status: 201, body: { ...row } };
  }

  /** `WO-1007` → `WO-1008`, `7` → `8`. */
  private nextKey(): unknown {
    const keys = this.rows.map((r) => r[this.key]);
    if (keys.length > 0 && keys.every((k) => typeof k === "number")) return Math.max(...(keys as number[])) + 1;
    const parts = keys.map((k) => /^(.*?)(\d+)$/.exec(String(k))).filter((m) => m !== null);
    const last = parts.sort((a, b) => Number(b[2]) - Number(a[2]))[0];
    return last ? `${last[1]}${String(Number(last[2]) + 1).padStart(last[2]!.length, "0")}` : String(keys.length + 1);
  }

  private list(req: HttpRequestSpec): MockResponseRule {
    const asked = new Map(Object.entries(req.query).map(([k, v]) => [k, [v].flat()] as const));
    const one = (names: readonly string[]): string | undefined => names.map((n) => asked.get(n)?.[0]).find((v) => v !== undefined);
    const known = new Set([...PAGE, ...SIZE, ...SKIP, ...SEARCH, ...SORT]);
    let found = this.rows;
    for (const [k, wanted] of asked) {
      if (known.has(k) || !this.rows.some((r) => k in r)) continue;
      found = found.filter((r) => wanted.includes(String(r[k])));
    }
    const text = one(SEARCH)?.trim().toLowerCase();
    if (text) found = found.filter((r) => Object.values(r).some((v) => typeof v === "string" && v.toLowerCase().includes(text)));
    const sort = one(SORT);
    if (sort) {
      const [field, down] = sort.startsWith("-") ? [sort.slice(1), -1] : [sort, 1];
      found = [...found].sort((a, b) => down * compare(a[field], b[field]));
    }
    const total = found.length;
    const size = Number(one(SIZE) ?? 0);
    const skip = one(SKIP) !== undefined ? Number(one(SKIP)) : (Math.max(1, Number(one(PAGE) ?? 1)) - 1) * size;
    if (size > 0) found = found.slice(skip, skip + size);
    const rows = found.map((r) => ({ ...r }));
    const shape = this.spec.answer;
    if (!shape) return { status: 200, body: rows };
    return { status: 200, body: Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, v === "$rows" ? rows : v === "$total" ? total : v])) };
  }
}

const no = (status: number, message: string): MockResponseRule => ({ status, body: { message } });

function compare(a: unknown, b: unknown): number {
  return typeof a === "number" && typeof b === "number" ? a - b : String(a ?? "").localeCompare(String(b ?? ""));
}
