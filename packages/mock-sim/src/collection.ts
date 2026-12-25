import type { HttpRequestSpec } from "@gembarq/host-bridge";
import type { MockCollection, MockResponseRule } from "./types.js";

type Row = Record<string, unknown>;

/** Names servers commonly use for paging and searching, in `?…`. */
const PAGE = ["page", "page[number]"];
const SIZE = ["page_size", "pageSize", "per_page", "perPage", "limit", "size", "page[size]"];
const SKIP = ["offset", "skip"];
const SEARCH = ["q", "search", "query"];
const SORT = ["sort", "sort_by", "sortBy", "order_by", "orderBy"];
/** Says which way to sort, when its value is `asc` or `desc`. */
const WAY = ["order", "dir", "direction", "sort_order", "sortOrder"];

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
  /** Kind of the key in the file; a server never gives a new row a number of a deleted one. */
  private readonly numbered: boolean;
  private lastKey: { readonly before: string; readonly n: number; readonly digits: number } | null = null;

  constructor(
    private readonly name: string,
    private readonly spec: MockCollection,
    private readonly now: () => number = Date.now,
    /** New rows are numbered `1`, `2`, … when there is no row to go by. */
    numbered = false,
  ) {
    this.key = spec.key ?? "id";
    this.rows = structuredClone(spec.rows ?? []) as Row[];
    this.numbered = this.rows.length > 0 ? this.rows.every((r) => typeof r[this.key] === "number") : numbered;
    for (const r of this.rows) this.sawKey(r[this.key]);
  }

  /** The rows as they are now. */
  current(): readonly Row[] {
    return this.rows;
  }

  /** The answer to a call. */
  answer(req: HttpRequestSpec): MockResponseRule {
    const base = this.spec.path.replace(/\/$/, "");
    const rest = req.path === base || req.path === `${base}/` ? "" : req.path.startsWith(`${base}/`) ? req.path.slice(base.length + 1) : null;
    const body = req.body.kind === "json" ? req.body.value : req.body.kind === "form" ? req.body.fields : {};
    const changes = req.method === "POST" || req.method === "PUT" || req.method === "PATCH";
    if (changes && (typeof body !== "object" || body === null || Array.isArray(body))) return no(400, "The server needs one row with its fields here");
    const sent = body as Row;
    if (rest === "") {
      if (req.method === "GET") return this.list(req);
      if (req.method === "POST") return this.add(sent);
      return no(405, `${req.method} does not work on ${base}`);
    }
    if (rest === null || rest.includes("/")) return no(404, `The collection "${this.name}" does not answer ${req.path}`);
    const id = plain(rest);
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
    const own = given !== undefined && given !== null && given !== "";
    if (own && this.rows.some((r) => String(r[this.key]) === String(given))) return no(409, `${String(given)} is already there`);
    const now = new Date(this.now()).toISOString();
    const fresh = Object.fromEntries(Object.entries(this.spec.new ?? {}).map(([k, v]) => [k, v === "$now" ? now : v]));
    const row: Row = { ...fresh, ...sent, [this.key]: own ? given : this.nextKey() };
    this.sawKey(row[this.key]);
    this.rows.unshift(row);
    return { status: 201, body: { ...row } };
  }

  private sawKey(key: unknown): void {
    const m = /^(.*?)(\d+)$/.exec(String(key ?? ""));
    if (m && Number(m[2]) > (this.lastKey?.n ?? -1)) this.lastKey = { before: m[1]!, n: Number(m[2]), digits: m[2]!.length };
  }

  /** `WO-1007` → `WO-1008`, `7` → `8`. */
  private nextKey(): unknown {
    const { before, n, digits } = this.lastKey ?? { before: "", n: 0, digits: 1 };
    return this.numbered ? n + 1 : `${before}${String(n + 1).padStart(digits, "0")}`;
  }

  private list(req: HttpRequestSpec): MockResponseRule {
    const asked = new Map(Object.entries(req.query).map(([k, v]) => [k, [v].flat()] as const));
    const one = (names: readonly string[]): string | undefined => names.map((n) => asked.get(n)?.[0]).find((v) => v !== undefined);
    const known = new Set([...PAGE, ...SIZE, ...SKIP, ...SEARCH, ...SORT]);
    const sorts = one(SORT) !== undefined;
    let found = this.rows;
    for (const [k, wanted] of asked) {
      if (sorts && WAY.includes(k) && wanted.every((v) => /^(asc|desc)/i.test(v))) continue;
      if (known.has(k) || wanted.every((v) => v === "") || !this.rows.some((r) => k in r)) continue;
      found = found.filter((r) => wanted.includes(String(r[k])));
    }
    const text = one(SEARCH)?.trim().toLowerCase();
    if (text) found = found.filter((r) => Object.values(r).some((v) => (typeof v === "string" || typeof v === "number") && String(v).toLowerCase().includes(text)));
    const sort = one(SORT);
    if (sort) {
      // `-name`, `name:desc`, `name desc`, or `sort=name&order=desc`.
      const [, minus, field, way] = /^([-+]?)([^\s:,]+)(?:[\s:,]+(\w+))?/.exec(sort) ?? [];
      const down = minus === "-" || /^desc/i.test(way ?? one(WAY) ?? "") ? -1 : 1;
      if (field) found = [...found].sort((x, y) => down * compare(x[field], y[field]));
    }
    const total = found.length;
    const count = (names: readonly string[], otherwise: number): number => {
      const n = Number(one(names) ?? otherwise);
      return Number.isInteger(n) && n >= 0 ? n : otherwise;
    };
    const size = count(SIZE, 0);
    const skip = one(SKIP) !== undefined ? count(SKIP, 0) : (Math.max(1, count(PAGE, 1)) - 1) * size;
    if (size > 0 || skip > 0) found = found.slice(skip, size > 0 ? skip + size : undefined);
    const rows = found.map((r) => ({ ...r }));
    const shape = this.spec.answer;
    if (!shape) return { status: 200, body: rows };
    return { status: 200, body: Object.fromEntries(Object.entries(shape).map(([k, v]) => [k, v === "$rows" ? rows : v === "$total" ? total : v])) };
  }
}

const no = (status: number, message: string): MockResponseRule => ({ status, body: { message } });

function compare(a: unknown, b: unknown): number {
  return typeof a === "number" && typeof b === "number" ? a - b : String(a ?? "").localeCompare(String(b ?? ""), "en", { numeric: true });
}

/** A part of an address as the app meant it; one that is not encoded right stays as it is. */
function plain(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
}
