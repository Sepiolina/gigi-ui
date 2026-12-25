/**
 * "Send a request" in one go (A-65): the author pastes an address, and Studio works out which
 * server it belongs to, what follows `?`, and the step that goes into the event. Pure; the window
 * is `ConnectDialog.svelte`.
 */
import { texts, tr } from "../i18n/index.js";
import type { ApiView, StateFieldSpec, ViewModel } from "@gembarq/ir-types/edit";
import { ownName, pathNames, serverForm, type Method, type RequestForm, type ValueRow } from "./connections.js";
import { nameWords } from "./catalog.js";
import { textSource } from "./forms.js";
import { parseSample, pascalName, shapeOf, singular, snakeName, takenNames, type SampleTypes } from "./sample-types.js";

/** A typed or pasted address, taken apart. */
export interface Address {
  /** `http://erp.local:8080`, or `null` when only a path was typed. */
  readonly server: string | null;
  readonly path: string;
  /** What follows `?`, with the values that were there. */
  readonly query: readonly ValueRow[];
}

/** Reads `http://erp.local:8080/orders/{id}?page=2`, `erp.local/orders` or `/orders`. */
export function readAddress(text: string): Address {
  const t = text.trim();
  const hash = t.split("#")[0]!;
  const cut = hash.indexOf("?");
  const front = cut < 0 ? hash : hash.slice(0, cut);
  const query = cut < 0 ? [] : queryRows(hash.slice(cut + 1));
  // `:id` is how many servers' own pages write a changing part.
  const tidy = (p: string): string => p.replace(/\/:([A-Za-z]\w*)/g, "/{$1}");
  if (front.startsWith("/")) return { server: null, path: tidy(front), query };
  const m = /^(?:(https?):\/\/)?([^/]*)(\/.*)?$/i.exec(front);
  if (!m || !m[2]) return { server: null, path: front, query };
  return { server: `${(m[1] ?? "http").toLowerCase()}://${m[2]}`, path: tidy(m[3] ?? "/"), query };
}

/** The type and source of a value that stood in an example. */
function guess(v: string): { type: string; example?: string } {
  if (v === "" || /^[{<].*[}>]$/.test(v)) return { type: "String" };
  if (/^-?(0|[1-9]\d{0,14})$/.test(v)) return { type: "Int", example: v };
  if (/^-?\d+\.\d+$/.test(v)) return { type: "Float", example: v };
  if (v === "true" || v === "false") return { type: "Bool", example: v };
  return { type: "String", example: plain(v) };
}

/** Text as a source that is never read as a template. */
const plain = (v: string): string => textSource(v.replace(/[{}]/g, "$&$&"));

function queryRows(q: string): ValueRow[] {
  const decode = (s: string): string => {
    try {
      return decodeURIComponent(s.replace(/\+/g, " "));
    } catch {
      return s;
    }
  };
  const byName = new Map<string, string[]>();
  for (const part of q.split("&").filter(Boolean)) {
    const at = part.indexOf("=");
    const name = decode(at < 0 ? part : part.slice(0, at));
    byName.set(name, [...(byName.get(name) ?? []), at < 0 ? "" : decode(part.slice(at + 1))]);
  }
  return [...byName].map(([name, values]) => {
    if (values.length === 1) return { name, optional: false, ...guess(values[0]!) };
    // The same name more than once is a list.
    const all = values.map(guess);
    const ints = all.every((g) => g.type === "Int");
    return { name, optional: false, type: ints ? "List<Int>" : "List<String>", example: `[${values.map((v) => (ints ? v : plain(v))).join(", ")}]` };
  });
}

/** Why an address can't be used yet, or `null`. `known`: a server is picked, so a path is enough. */
export function sendProblem(text: string, known: boolean): string | null {
  const t = text.trim();
  if (!t) return known ? tr("Type what comes after the server's address, such as /orders.") : "Paste the address, such as http://erp.local:8080/orders.";
  const a = readAddress(t);
  if (a.server === null) return known ? null : "Start with the server's address, such as http://erp.local:8080/orders.";
  if (a.server.includes("@")) return tr("Leave the user name and password out. Tick “The server asks for a key” instead.");
  try {
    return new URL(a.server).hostname ? null : "This is not a full address. Example: http://erp.local:8080/orders";
  } catch {
    return "This is not a full address. Example: http://erp.local:8080/orders";
  }
}

/** The address of a server as the app has it, `null` when each PC sets it or code works it out. */
export function addressOf(view: ViewModel, api: ApiView): string | null {
  return serverForm(view, api).address?.trim().replace(/\/+$/, "") || null;
}

/** The server of the app that an address belongs to, and what is left of the path. */
export function serverAt(view: ViewModel, a: Address): { readonly api: ApiView; readonly path: string } | null {
  if (a.server === null) return null;
  let best: { api: ApiView; path: string; length: number } | null = null;
  for (const api of view.apis) {
    const base = addressOf(view, api);
    const b = base === null ? null : readAddress(base);
    if (!b?.server || b.server.toLowerCase() !== a.server.toLowerCase()) continue;
    const front = b.path === "/" ? "" : b.path;
    if (a.path !== front && !a.path.startsWith(`${front}/`)) continue;
    if (!best || front.length > best.length) best = { api, path: a.path.slice(front.length) || "/", length: front.length };
  }
  return best && { api: best.api, path: best.path };
}

/** A name for the server at an address: `http://erp.local:8080` → `Erp`. */
export function nameForServer(server: string, view: ViewModel): string {
  const host = server.replace(/^https?:\/\//i, "").replace(/:\d+$/, "");
  const parts = /^[\d.]+$|^\[|^localhost$/i.test(host) ? [] : host.split(".").filter((p) => !/^(www|api|rest)$/i.test(p));
  const base = parts[0] ? pascalName(snakeName(parts[0])) : "Server";
  return ownName(/^[A-Za-z]/.test(base) ? base : `Server${base}`, takenNames(view));
}

/** A part of a pasted path that looks like one certain thing: `/orders/WO-1001` → `WO-1001`. */
export function changingPart(path: string): { readonly text: string; readonly name: string; readonly path: string } | null {
  const parts = path.split("/");
  for (let i = parts.length - 1; i > 1; i--) {
    const p = parts[i]!;
    // Versions such as /v2/ stay as they are.
    if (!/\d/.test(p) || p.includes("{") || /^v\d+$/i.test(p)) continue;
    const before = parts[i - 1]!;
    const name = /^[A-Za-z][\w-]*$/.test(before) ? `${singular(snakeName(before))}_id` : "id";
    if (pathNames(path).includes(name)) return null;
    let text = p;
    try {
      text = decodeURIComponent(p);
    } catch {
      // Kept as typed.
    }
    return { text, name, path: [...parts.slice(0, i), `{${name}}`, ...parts.slice(i + 1)].join("/") };
  }
  return null;
}

// ---- the step in the event ----------------------------------------------------------------

/** What the event does when the request worked. */
export type Then = { readonly kind: "say" } | { readonly kind: "keep"; /** A field of the answer; missing = all of it. */ readonly field?: string };

export interface ThenChoice {
  readonly id: string;
  readonly label: string;
  readonly then: Then;
}

const EMPTY_VALUES: Readonly<Record<string, string>> = { String: '""', Int: "0", Float: "0.0", Bool: "false" };

/** What can be done with an answer, the most useful first. `canKeep`: there is a screen for a new value. */
export function thenChoices(answer: SampleTypes | null, canKeep: boolean): ThenChoice[] {
  const say: ThenChoice = { id: "say", label: tr("Show the message “Done”"), then: { kind: "say" } };
  if (!answer || answer.typeSrc === "Unit" || !canKeep) return [say];
  const list = answer.typeSrc.startsWith("List<");
  const whole: ThenChoice = { id: "keep", label: list ? tr("Keep the list on this screen") : tr("Keep the whole answer on this screen"), then: { kind: "keep" } };
  const fields = list ? [] : answer.fields.map((f): ThenChoice => ({ id: `keep:${f.name}`, label: tr("Keep the {1} on this screen", nameWords(f.name)), then: { kind: "keep", field: f.name } }));
  return list ? [whole, say] : [say, ...fields, whole];
}

/** The value of the screen that keeps the answer. */
export function keptField(then: Then, request: string, answer: SampleTypes, taken: ReadonlySet<string>): StateFieldSpec | null {
  if (then.kind !== "keep") return null;
  const typeSrc = then.field === undefined ? answer.typeSrc : answer.fields.find((f) => f.name === then.field)?.ty;
  if (!typeSrc) return null;
  const name = ownName(then.field ?? request.replace(/^(get|read|fetch|load|send|save)_(?=\w)/, ""), taken);
  const start = typeSrc.startsWith("List<") ? "[]" : EMPTY_VALUES[typeSrc];
  return { name, typeSrc: start === undefined && !typeSrc.endsWith("?") ? `${typeSrc}?` : typeSrc, initSrc: start ?? "none" };
}

/** Values that stood in the example, by the request's parameter (`page`) or field (`data.qty`). */
export function exampleValues(f: RequestForm, params: readonly { readonly name: string; readonly wire?: string | undefined }[], path: Readonly<Record<string, string>>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, v] of Object.entries(path)) if (pathNames(f.path).includes(name)) out[name] = guess(v).type === f.pathTypes[name] ? (guess(v).example ?? plain(v)) : plain(v);
  for (const p of params) {
    const row = [...f.query, ...f.headers].find((q) => q.name.trim() === (p.wire ?? p.name));
    if (row?.example !== undefined && guessFits(row)) out[p.name] = row.example;
  }
  const sent = f.body.kind === "sample" ? parseSample(f.body.text) : null;
  if (sent?.ok && shapeOf(sent.value).k === "record") {
    for (const [k, v] of Object.entries(sent.value as Record<string, unknown>)) {
      const src = typeof v === "string" ? plain(v) : typeof v === "number" || typeof v === "boolean" ? String(v) : null;
      if (src !== null) out[`body.${snakeName(k)}`] = src;
    }
  }
  return out;
}

/** The author may have changed the kind after pasting: the example then no longer fits. */
function guessFits(row: ValueRow): boolean {
  const e = row.example ?? "";
  if (row.type === "String") return e.startsWith('"');
  if (row.type.startsWith("List<")) return e.startsWith("[");
  return row.type === "Int" ? /^-?\d+$/.test(e) : row.type === "Float" ? /^-?[\d.]+$/.test(e) : row.type === "Bool" ? /^(true|false)$/.test(e) : false;
}

/** What the window hands back for the event. */
export interface SendStep {
  readonly then: Then;
  readonly keep: StateFieldSpec | null;
  readonly values: Readonly<Record<string, string>>;
}

/** The step's "it worked" row filled in: `Ok(answer) => {}` → what the author picked. */
export function withThen(src: string, step: SendStep): string {
  const answer = step.then.kind === "keep" && step.then.field !== undefined ? `answer.${step.then.field}` : "answer";
  return step.keep ? src.replace("Ok(answer) => {}", `Ok(answer) => set local.${step.keep.name} = ${answer}`) : src.replace("Ok(answer) => {}", 'Ok(_) => toast.success("Done")');
}

/** Short words for the method list: the method itself is what engineers look for. */
export const METHOD_WORDS: Readonly<Record<Method, string>> = texts("all", { GET: "GET · read", POST: "POST · send", PUT: "PUT · replace", PATCH: "PATCH · change", DELETE: "DELETE · delete" });
