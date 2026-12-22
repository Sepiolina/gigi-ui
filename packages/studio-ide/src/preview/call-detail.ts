import type { HttpBodySpec, HttpRequestSpec, HttpResponse } from "@gembarq/host-bridge";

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
        .map((p) => (p.kind === "json" ? `${p.name}: ${show(p.value)}` : p.kind === "file" ? `${p.name}: 1 file` : `${p.name}: ${p.fileIds.length} files`))
        .join("\n");
  }
}

const SECRET = /auth|token|key|secret|cookie|password/i;

export function callDetail(id: number, spec: HttpRequestSpec, res: HttpResponse, tries: number, sample: boolean): CallDetail {
  const query = Object.entries(spec.query).map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
  const err = res.ok ? null : res.error;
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
  };
}
