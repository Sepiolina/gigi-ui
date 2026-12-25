import { texts, tr } from "../i18n/index.js";
import type { HttpBodySpec, HttpRequestSpec, HttpResponse, SentFields } from "@gembarq/host-bridge";
import type { MockResponseRule, MockRulePlace, NotSent } from "@gembarq/mock-sim";
import { HTTP_STATUS_WORDS } from "@gembarq/runtime-core";

/**
 * What one API call in Preview sent and got back (A-50), as text ready to show. It lives in the
 * running Preview only: it is never written to a log, a file or the Timeline's **Copy**.
 */
export interface CallDetail {
  /** Number of the call in this Preview; a log line's `call` names it. */
  readonly id: number;
  readonly name: string;
  readonly method: string;
  /** Path with its query. */
  readonly path: string;
  /** Header names and values, without the ones that carry a key. */
  readonly headers: readonly (readonly [string, string])[];
  /** Name of the sign-in the call uses, `""` for a key the app gives itself, `null` for none. */
  readonly signIn: string | null;
  /** What was sent, or `null` when there is no body. */
  readonly sent: string | null;
  /** Status, or why there is no answer. */
  readonly status: number | "timeout" | "network" | "denied" | "unreadable";
  /** What came back, or `null` when nothing did. */
  readonly answer: string | null;
  readonly tries: number;
  /** The answer was made up from the type: no scenario mentions the call (A-48). */
  readonly sample: boolean;
  /** The request has cases, but none of them fits this call (A-73). */
  readonly noCase?: boolean;
  /** A real test server answered (A-52). */
  readonly live?: boolean;
  /** Why the simulator answered although Live mode is on. */
  readonly notSent?: NotSent;
  /** The case of the made-up server that answered (A-72). */
  readonly rule?: MockRulePlace;
  /** The author switched the request to this answer for now (A-74). */
  readonly switched?: boolean;
  /** What to keep when the author saves a test server's answer as mock data. */
  readonly recorded?: RecordedCall;
}

/** A call to a test server as mock data needs it (A-52). */
export interface RecordedCall {
  /** `Api.request`. */
  readonly key: string;
  readonly method: string;
  readonly path: string;
  readonly query: SentFields;
  /** The JSON body, or `null`. */
  readonly body: unknown;
  readonly rule: MockResponseRule;
}

/** Longer answers are not kept for saving. */
const MAX_RECORDED = 200_000;

function recordedCall(spec: HttpRequestSpec, res: HttpResponse): RecordedCall | null {
  if (!res.ok && res.error.tag !== "Status") return null;
  const rule: MockResponseRule = res.ok ? { status: res.status, body: res.body ?? null } : { status: (res.error as { code: number }).code, body: (res.error as { body: string }).body };
  if (JSON.stringify(rule).length > MAX_RECORDED) return null;
  return { key: `${spec.api}.${spec.endpoint}`, method: spec.method, path: spec.path, query: { ...spec.query }, body: spec.body.kind === "json" ? spec.body.value : null, rule };
}

const NO_ANSWER = texts("all", {
  timeout: "No answer in time",
  network: "No connection",
  denied: "Not allowed by this PC's settings",
  unreadable: "The answer could not be read",
});

/** What a call's status means, in words. */
export function statusWords(status: CallDetail["status"]): string {
  if (typeof status !== "number") return NO_ANSWER[status];
  if (status >= 300 && status < 400) return tr("the server points to another address, which Studio does not follow");
  const words = HTTP_STATUS_WORDS[status];
  return words ? tr(words) : status < 300 ? tr("it worked") : tr("the server said no");
}

/** Longest text kept of a body; more would only slow the Timeline down. */
const MAX_TEXT = 20_000;

function show(v: unknown): string {
  const s = typeof v === "string" ? v : (JSON.stringify(v, null, 2) ?? "");
  return s.length > MAX_TEXT ? `${s.slice(0, MAX_TEXT)}\n… (${s.length - MAX_TEXT} more characters)` : s;
}

function bodyText(b: HttpBodySpec): string | null {
  switch (b.kind) {
    case "none":
      return null;
    case "json":
      return show(b.value);
    case "form":
      return show(b.fields);
    case "multipart":
      return b.parts
        .map((p) => (p.kind === "json" || p.kind === "text" ? `${p.name}: ${show(p.value)}` : p.kind === "file" ? `${p.name}: 1 file` : `${p.name}: ${p.fileIds.length} files`))
        .join("\n");
  }
}

/** `tag=a&tag=b`: what follows `?`; a list repeats its name. */
export function queryText(query: SentFields): string {
  return Object.entries(query).flatMap(([k, v]) => [v].flat().map((x) => `${encodeURIComponent(k)}=${encodeURIComponent(x)}`)).join("&");
}

const SECRET = /auth|token|key|secret|cookie|password/i;

export function callDetail(id: number, spec: HttpRequestSpec, res: HttpResponse, tries: number, sample: boolean, how: { readonly live?: boolean | undefined; readonly notSent?: NotSent | undefined; readonly rule?: MockRulePlace | undefined; readonly noCase?: boolean | undefined; readonly switched?: boolean | undefined } = {}): CallDetail {
  const query = queryText(spec.query);
  const err = res.ok ? null : res.error;
  const recorded = how.live ? recordedCall(spec, res) : null;
  return {
    id,
    name: `${spec.api}.${spec.endpoint}`,
    method: spec.method,
    path: query ? `${spec.path}?${query}` : spec.path,
    headers: Object.entries(spec.headers).map(([k, v]) => [k, SECRET.test(k) ? "(hidden)" : v] as const),
    signIn: spec.auth.kind === "none" ? null : spec.auth.kind === "profile" ? spec.auth.name : "",
    sent: bodyText(spec.body),
    status: res.ok ? res.status : err!.tag === "Status" ? err!.code : ({ Timeout: "timeout", Network: "network", Denied: "denied", Decode: "unreadable" } as const)[err!.tag],
    answer: res.ok ? (res.body === undefined || res.body === null || res.body === "" ? null : show(res.body)) : err!.tag === "Status" ? err!.body || null : "message" in err! ? err!.message : null,
    tries,
    sample,
    ...(how.noCase ? { noCase: true } : {}),
    ...(how.live ? { live: true } : {}),
    ...(how.notSent ? { notSent: how.notSent } : {}),
    ...(how.rule ? { rule: how.rule } : {}),
    ...(how.switched ? { switched: true } : {}),
    ...(recorded ? { recorded } : {}),
  };
}
