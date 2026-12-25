/**
 * Reads a server's OpenAPI description (3.x, or Swagger 2.0) and writes the requests an author
 * picks (A-52). Pure: the file comes from the author's disk, and links to other files or servers
 * in it are never followed.
 */
import { tr } from "../i18n/index.js";
import type { ApiView, EditCommand, ParamSpec, ViewModel } from "@gembarq/ir-types/edit";
import { addressWords, hasBody, METHODS, nameFromPath, nameProblem, ownName, type Method } from "./connections.js";
import { textOf } from "./forms.js";
import { caseOf, knownTypes, pascalName, snakeName, takenNames, typesOf, type JsonCase, type Shape } from "./sample-types.js";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const obj = (v: unknown): Obj => (isObj(v) ? v : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

interface ApiParam {
  /** Name in the app. */
  readonly name: string;
  /** Name on the server when the app's own is another one. */
  readonly wire?: string;
  readonly place: "path" | "query" | "header" | "part";
  readonly typeSrc: string;
}

/** One request of the description. */
export interface ApiOperation {
  readonly id: string;
  readonly method: Method;
  readonly path: string;
  /** Suggested name in the app. */
  readonly name: string;
  readonly summary: string;
  /** Group the server puts it in. */
  readonly tag: string;
  readonly params: readonly ApiParam[];
  /** What is sent and what comes back; `null` = nothing. */
  readonly body: Shape | null;
  readonly answer: Shape | null;
  /** The body is a web form, not JSON. */
  readonly form: "form" | "multipart" | null;
  /** What Studio left out or guessed, in plain words. */
  readonly notes: readonly string[];
  /** Why it can't be added, or `null`. */
  readonly cannot: string | null;
}

export interface ApiDescription {
  readonly title: string;
  /** Path every request starts with, from the server's address (`/api/v1`), or `""`. */
  readonly base: string;
  readonly operations: readonly ApiOperation[];
}

export type ParsedDescription = { readonly ok: true; readonly api: ApiDescription } | { readonly ok: false; readonly message: string };

const MAX_TEXT = 20_000_000;
const MAX_OPERATIONS = 2000;
/** Deeper than this stays raw JSON. */
const MAX_DEPTH = 12;
/** Fields looked at for one request, so a description that repeats itself can't hang Studio. */
const MAX_FIELDS = 3000;

/** Follows `#/…` links inside the file; `null` for one that leads elsewhere or nowhere. */
function follow(root: Obj, v: unknown): { readonly value: Obj; readonly refs: readonly string[] } | null {
  let now = v;
  const refs: string[] = [];
  while (isObj(now) && typeof now["$ref"] === "string") {
    const ref = now["$ref"];
    if (!ref.startsWith("#/") || refs.includes(ref)) return null;
    refs.push(ref);
    let at: unknown = root;
    for (const raw of ref.slice(2).split("/")) {
      const key = raw.replace(/~1/g, "/").replace(/~0/g, "~");
      at = (isObj(at) || Array.isArray(at)) && Object.hasOwn(at, key) ? (at as Obj)[key] : undefined;
    }
    now = at;
  }
  return isObj(now) ? { value: now, refs } : null;
}

const ANY: Shape = { k: "any" };
const optional = (s: Shape): Shape => (s.k === "opt" || s.k === "any" ? s : { k: "opt", of: s });

/** Turns JSON Schema into the shapes a pasted sample gives. */
class SchemaReader {
  readonly notes = new Set<string>();
  private fields = 0;
  constructor(private readonly root: Obj) {}

  read(v: unknown, seen: readonly string[] = [], what = tr("The answer")): Shape {
    const hit = follow(this.root, v);
    if (!hit) {
      if (isObj(v) && v["$ref"]) this.notes.add(tr("{1} is described in another file, so it stays as raw JSON.", what));
      return ANY;
    }
    if (hit.refs.some((r) => seen.includes(r)) || seen.length > MAX_DEPTH) {
      this.notes.add(tr("{1} contains itself, so the inner one stays as raw JSON.", what));
      return ANY;
    }
    const s = hit.value;
    const path = [...seen, ...hit.refs];
    const types = Array.isArray(s["type"]) ? s["type"].map(str) : [str(s["type"])];
    const nullable = s["nullable"] === true || s["x-nullable"] === true || types.includes("null");
    const shape = this.plain(s, types.find((t) => t !== "null") ?? "", path, hit.refs.at(-1), what);
    return nullable ? optional(shape) : shape;
  }

  private plain(s: Obj, type: string, seen: readonly string[], ref: string | undefined, what: string): Shape {
    const parts = list(s["allOf"]);
    if (parts.length) return this.merged(s, parts, seen, ref, what);
    const either = [...list(s["oneOf"]), ...list(s["anyOf"])];
    if (either.length) {
      const real = either.filter((x) => !(isObj(x) && x["type"] === "null"));
      if (real.length === 1) {
        const only = this.read(real[0], seen, what);
        return real.length < either.length ? optional(only) : only;
      }
      this.notes.add(tr("{1} can have different forms, so it stays as raw JSON.", what));
      return ANY;
    }
    switch (type) {
      case "string":
        return { k: s["format"] === "date-time" ? "time" : "text" };
      case "integer":
        return { k: "int" };
      case "number":
        return { k: "float" };
      case "boolean":
        return { k: "bool" };
      case "array":
        return { k: "list", of: s["items"] === undefined ? ANY : this.read(s["items"], [...seen, ""], what) };
    }
    if (isObj(s["properties"]) && Object.keys(s["properties"]).length) return this.record(s, seen, ref);
    if (isObj(s["additionalProperties"]) && Object.keys(s["additionalProperties"]).length) return { k: "map", of: this.read(s["additionalProperties"], [...seen, ""], what) };
    if (!type && list(s["enum"]).length && list(s["enum"]).every((x) => typeof x === "string")) return { k: "text" };
    return ANY;
  }

  private record(s: Obj, seen: readonly string[], ref: string | undefined): Shape {
    const required = new Set(list(s["required"]).map(str));
    const fields = new Map<string, Shape>();
    for (const [key, sub] of Object.entries(obj(s["properties"]))) {
      if (++this.fields > MAX_FIELDS) {
        this.notes.add(tr("This request is very large. Only its first part was read."));
        break;
      }
      const shape = this.read(sub, [...seen, ""], `“${key}”`);
      fields.set(key, required.has(key) ? shape : optional(shape));
    }
    const name = nameOfRef(ref);
    return { k: "record", fields, ...(name ? { name } : {}) };
  }

  /** `allOf`: one record with the fields of all of them. */
  private merged(s: Obj, parts: readonly unknown[], seen: readonly string[], ref: string | undefined, what: string): Shape {
    const own = isObj(s["properties"]) ? [this.record(s, seen, undefined)] : [];
    const all = [...parts.map((p) => this.read(p, [...seen, ""], what)), ...own];
    if (all.length === 1) return all[0]!;
    if (!all.every((x) => x.k === "record")) return ANY;
    const fields = new Map(all.flatMap((x) => [...(x as { fields: ReadonlyMap<string, Shape> }).fields]));
    const name = nameOfRef(ref);
    return { k: "record", fields, ...(name ? { name } : {}) };
  }
}

/** `#/components/schemas/Acme.WorkItem` → `WorkItem`. */
function nameOfRef(ref: string | undefined): string | undefined {
  const last = ref?.split("/").at(-1)?.replace(/~1/g, "/").replace(/`.*$/, "").split(/[.+/]/).filter(Boolean).at(-1);
  return last && /[A-Za-z]/.test(last) ? pascalName(last) : undefined;
}

const SIMPLE: Partial<Record<Shape["k"], string>> = { bool: "Bool", int: "Int", float: "Float", text: "String", time: "Timestamp" };
const IDENT = /^[A-Za-z][A-Za-z0-9_]*$/;

/** The JSON schema of a `content` map, `undefined` when there is content but no JSON. */
function jsonOf(content: Obj): { readonly schema: unknown } | undefined {
  const type = Object.keys(content).find((t) => /^application\/(.+\+)?json\b/i.test(t) || t === "*/*" || /^text\/json\b/i.test(t));
  return type === undefined ? undefined : { schema: obj(content[type])["schema"] };
}

function operation(root: Obj, path: string, method: Method, op: Obj, shared: readonly unknown[], old: boolean): ApiOperation {
  const reader = new SchemaReader(root);
  const notes: string[] = [];
  let cannot: string | null = null;
  const no = (why: string): void => void (cannot ??= why);
  if (op["deprecated"] === true) notes.push(tr("The server says not to use it any more."));

  // The request's own parameters win over the ones of its path.
  const byKey = new Map<string, Obj>();
  for (const p of [...shared, ...list(op["parameters"])]) {
    const hit = follow(root, p)?.value;
    if (hit) byKey.set(`${str(hit["in"])} ${str(hit["name"])}`, hit);
  }
  const params: ApiParam[] = [];
  const taken = new Set<string>();
  const add = (server: string, place: ApiParam["place"], typeSrc: string): void => {
    const name = ownName(server, taken);
    taken.add(name);
    params.push({ name, place, typeSrc, ...(name === server ? {} : { wire: server }) });
  };
  /** The type of a value that is one text, number or yes/no, or a list of them. */
  const simple = (s: Shape): string | undefined => (s.k === "opt" ? simple(s.of) : s.k === "list" ? (SIMPLE[s.of.k] ? `List<${SIMPLE[s.of.k]}>` : undefined) : SIMPLE[s.k]);
  let body: Shape | null = null;
  let form: ApiOperation["form"] = null;
  /** Fields of a web form in the older version of the format. */
  const oldForm: Obj[] = [];
  let shownPath = path;
  /** A web form: its fields become the body's record, or parts next to files. */
  function webForm(schema: Obj, files: boolean): void {
    if (!files) {
      const s = reader.read(schema, [], tr("What is sent"));
      if (s.k === "record" && [...s.fields.values()].every((f) => simple(f))) [body, form] = [s, "form"];
      else no(tr("It sends a form in a way Studio can't read."));
      return;
    }
    form = "multipart";
    const required = new Set(list(schema["required"]).map(str));
    const isFile = (v: unknown): boolean => {
      const s = follow(root, v)?.value ?? {};
      return s["type"] === "file" || (s["type"] === "string" && (s["format"] === "binary" || "contentMediaType" in s));
    };
    for (const [name, sub] of Object.entries(obj(schema["properties"]))) {
      const s = follow(root, sub)?.value ?? {};
      const type = isFile(s) ? "File" : s["type"] === "array" && isFile(s["items"]) ? "List<File>" : simple(reader.read(s, [], `“${name}”`));
      if (type && name && !/["\\]/.test(name)) add(name, "part", `${type}${required.has(name) ? "" : "?"}`);
      else if (required.has(name)) no(tr("It needs “{1}”, which an app can't send.", name));
      else notes.push(tr("“{1}” is left out: an app can't send it.", name));
    }
    if (!params.some((p) => p.place === "part")) no(tr("It sends a form in a way Studio can't read."));
  }

  for (const p of byKey.values()) {
    const place = str(p["in"]);
    const name = str(p["name"]);
    const required = p["required"] === true;
    if (place === "body") {
      body = reader.read(p["schema"], [], tr("What is sent"));
      continue;
    }
    if (place === "formData") {
      oldForm.push(p);
      continue;
    }
    if (place === "path") {
      const type = SIMPLE[reader.read(old ? p : p["schema"], [], `“${name}”`).k] ?? "String";
      const own = ownName(name, taken);
      taken.add(own);
      shownPath = shownPath.replaceAll(`{${name}}`, `{${own}}`);
      params.push({ name: own, place, typeSrc: type });
      continue;
    }
    // Sign-in belongs to the connection.
    if (place === "header" && /^(authorization|accept|content-type)$/i.test(name)) continue;
    const shape = place === "query" || place === "header" ? reader.read(old ? p : p["schema"], [], `“${name}”`) : null;
    const type = shape ? simple(shape) : undefined;
    if (!type || !name || /["\\]/.test(name)) {
      if (required) no(tr("It needs “{1}”, which an app can't send.", name));
      else notes.push(tr("“{1}” is left out: an app can't send it.", name));
      continue;
    }
    add(name, place as "query" | "header", `${type}${required ? "" : "?"}`);
  }
  for (const m of shownPath.matchAll(/\{([^}]*)\}/g)) {
    if (!params.some((p) => p.place === "path" && p.name === m[1])) {
      if (IDENT.test(m[1]!) && !nameProblem(m[1]!, new Set())) params.push({ name: m[1]!, place: "path", typeSrc: "String" });
      else no(tr("Its path is written in a way Studio can't read."));
    }
  }
  if (!shownPath.startsWith("/") || /[\s"\\?#]/.test(shownPath)) no(tr("Its path is written in a way Studio can't read."));

  if (op["requestBody"] !== undefined) {
    const rb = follow(root, op["requestBody"])?.value ?? {};
    const content = obj(rb["content"]);
    const json = jsonOf(content);
    const kind = Object.keys(content).find((t) => /^(multipart\/form-data|application\/x-www-form-urlencoded)\b/i.test(t));
    if (json) body = reader.read(json.schema, [], tr("What is sent"));
    else if (kind) webForm(follow(root, obj(content[kind])["schema"])?.value ?? {}, /^multipart/i.test(kind));
    else if (Object.keys(content).length) no(tr("It sends something other than JSON or a form."));
  }
  if (oldForm.length) {
    const required = oldForm.filter((p) => p["required"] === true).map((p) => p["name"]);
    webForm({ type: "object", required, properties: Object.fromEntries(oldForm.map((p) => [str(p["name"]), p])) }, oldForm.some((p) => p["type"] === "file"));
  }
  if ((body || form) && !hasBody(method)) {
    body = null;
    form = null;
    no(tr("It sends data in a way an app can't."));
  }

  const responses = obj(op["responses"]);
  const code = Object.keys(responses).filter((c) => /^2(\d\d|XX)$/i.test(c)).sort()[0] ?? (responses["default"] ? "default" : undefined);
  const res = code ? (follow(root, responses[code])?.value ?? {}) : {};
  let answer: Shape | null = null;
  if (old) answer = res["schema"] === undefined ? null : reader.read(res["schema"]);
  else {
    const content = obj(res["content"]);
    const json = jsonOf(content);
    if (json) answer = json.schema === undefined ? ANY : reader.read(json.schema);
    else if (Object.keys(content).length) no(tr("It does not answer with JSON."));
  }

  const wanted = snakeName(str(op["operationId"]).replace(/^.*[./]/, ""));
  const name = str(op["operationId"]) && !nameProblem(wanted, new Set()) ? wanted : nameFromPath(shownPath, method) || "request";
  return {
    id: `${method} ${path}`,
    method,
    path: shownPath,
    name,
    summary: (str(op["summary"]) || str(op["description"])).split("\n")[0]!.trim(),
    tag: str(list(op["tags"])[0]),
    params,
    body,
    answer,
    form,
    notes: [...notes, ...reader.notes],
    cannot,
  };
}

/** Path part of the server's address; its host is never used. */
function baseOf(root: Obj, old: boolean): string {
  const raw = old ? str(root["basePath"]) : str(obj(list(root["servers"])[0])["url"]);
  if (/[{}]/.test(raw)) return "";
  try {
    const p = new URL(raw || "/", "http://server.invalid/").pathname.replace(/\/+$/, "");
    return /["\\{}]/.test(p) ? "" : p;
  } catch {
    return "";
  }
}

/** Reads the text of an OpenAPI file. */
export function parseOpenApi(text: string): ParsedDescription {
  if (text.length > MAX_TEXT) return { ok: false, message: tr("This file is too large.") };
  let root: unknown;
  try {
    root = JSON.parse(text.replace(/^\uFEFF/, ""));
  } catch {
    if (/^\s*(#.*\n\s*)*["']?(openapi|swagger)["']?\s*:/m.test(text)) return { ok: false, message: tr("This file is YAML. Studio reads the JSON version: most servers offer both, often at /openapi.json or /swagger/v1/swagger.json.") };
    return { ok: false, message: tr("This is not a JSON file.") };
  }
  if (!isObj(root)) return { ok: false, message: tr("This is not an OpenAPI file.") };
  const old = str(root["swagger"]).startsWith("2");
  if (!old && !str(root["openapi"]).startsWith("3")) return { ok: false, message: tr("This is JSON, but not an OpenAPI file. It has no “openapi” or “swagger” version.") };
  const operations: ApiOperation[] = [];
  for (const [path, item] of Object.entries(obj(root["paths"]))) {
    const at = follow(root, item)?.value ?? {};
    for (const m of METHODS) {
      const op = at[m.id.toLowerCase()];
      if (isObj(op) && operations.length < MAX_OPERATIONS) operations.push(operation(root, path, m.id, op, list(at["parameters"]), old));
    }
  }
  if (!operations.length) return { ok: false, message: tr("This file describes no requests.") };
  return { ok: true, api: { title: str(obj(root["info"])["title"]), base: baseOf(root, old), operations } };
}

/** What goes in front of every path: the description's own base unless the address has it. */
export function pathPrefix(base: string, view: ViewModel, api: ApiView): string {
  if (!base) return "";
  try {
    const own = new URL(addressWords(view, api).replace(/, unless.*$/, "")).pathname.replace(/\/+$/, "");
    return own.endsWith(base) ? "" : base;
  } catch {
    return base;
  }
}

/** Whether the connection has this request already. */
export function alreadyThere(op: ApiOperation, api: ApiView, prefix: string): boolean {
  const flat = (p: string): string => p.replace(/\{[^}]*\}/g, "{}");
  return api.endpoints.some((e) => e.method === op.method && flat(e.path) === flat(prefix + op.path));
}

/** The commands that add the picked requests. Send them in order, each with the api's newest node. */
export function planImport(ops: readonly ApiOperation[], view: ViewModel, api: ApiView, prefix: string): Extract<EditCommand, { kind: "upsert_endpoint" }>[] {
  const written = api.settings.find((s) => s.name === "json_case")?.exprSrc;
  const first = written === undefined && api.endpoints.length === 0;
  const own = written === undefined ? null : (textOf(written) as JsonCase | "snake");
  const jsonCase: JsonCase = first ? caseOf(ops.flatMap((o) => [o.body, o.answer].filter((x) => x !== null))) : own === "snake" ? null : own;
  const taken = takenNames(view);
  const known = knownTypes(view);
  const names = new Set(api.endpoints.map((e) => e.name));
  return ops.map((op, i) => {
    let name = op.name;
    for (let n = 2; names.has(name); n++) name = `${op.name}_${n}`;
    names.add(name);
    const noun = pascalName(name.replace(/^(get|read|fetch|load|list|find)_(?=\w)/, ""));
    const answer = op.answer ? typesOf(op.answer, hasBody(op.method) || op.method === "DELETE" ? `${noun}Answer` : noun, jsonCase, taken, known) : null;
    const sent = op.body ? typesOf(op.body, `${noun}Request`, jsonCase, taken, known, true) : null;
    const params: ParamSpec[] = op.params.map((p) => ({
      name: p.name,
      typeSrc: p.typeSrc,
      ...(p.wire === undefined ? {} : { wire: p.wire }),
      ...(p.place === "header" || p.place === "part" || (p.place === "query" && hasBody(op.method)) ? { kind: p.place } : {}),
    }));
    if (sent) {
      let data = "data";
      for (let n = 2; params.some((p) => p.name === data); n++) data = `data_${n}`;
      params.push({ name: data, typeSrc: sent.typeSrc });
    }
    return {
      kind: "upsert_endpoint",
      api: api.node,
      endpoint: { name, method: op.method, path: prefix + op.path, params, ...(op.form ? { bodyMode: op.form } : {}), responseSrc: answer?.typeSrc ?? "Unit", settings: op.method === "PATCH" && sent ? [{ name: "omit_none", exprSrc: "true" }] : [] },
      decls: [...(answer?.decls ?? []), ...(sent?.decls ?? [])],
      apiSettings: i === 0 && first && jsonCase ? [{ name: "json_case", exprSrc: `"${jsonCase}"` }] : [],
    };
  });
}
