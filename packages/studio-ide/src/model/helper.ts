import type { DiagnosticView, EventView, Span, ViewModel, WidgetView } from "@gembarq/ir-types/edit";

/**
 * The small-scope helper (A-36): a local language model rewrites **one event** at a time from a
 * sentence. Studio gives it the event's code, the names in scope with their types and a short
 * language sheet; the compiler checks every answer and sends readable errors back for up to
 * {@link MAX_ATTEMPTS} attempts. Nothing is applied until the author accepts the diff.
 */

/** Where the model runs: any OpenAI-compatible chat server on this machine. */
export interface HelperSettings {
  /** Base URL, e.g. `http://localhost:11434/v1` (Ollama) or `http://127.0.0.1:8080/v1` (llama.cpp). */
  readonly url: string;
  /** Model name as the server knows it. */
  readonly model: string;
}

export const DEFAULT_HELPER: HelperSettings = { url: "http://localhost:11434/v1", model: "qwen2.5-coder:3b" };
export const HELPER_KEY = "gembarq.studio.helper";
/** One answer plus two corrections. */
export const MAX_ATTEMPTS = 3;

export interface ChatMessage {
  readonly role: "system" | "user" | "assistant";
  readonly content: string;
}

/**
 * A short language sheet: what a small model needs to write one event. `gembarq-c corpus` uses
 * the same text (`crates/gembarq-c/src/corpus_cmd.rs`); a test keeps them equal.
 */
export const LANGUAGE_SHEET = `You edit one event of a Gembarq station app. Gembarq is a small language for factory screens.
Event: on <trigger> [as label] [drop_if_busy|cancel_previous|queue] [when <condition>] { statements }
Triggers: station.enter, station.exit, <widget>.click, <widget>.changed(v), <behavior>.<event>(args), change local.x
Statements, one per line:
  set local.x = value   set local.n += 1   reset local.x   let name = value
  goto Station   stop   wait 2s
  when cond { ... } else when cond { ... } else { ... }
  match value { Pattern => statement ... }   (one arm per line; a block arm is Pattern => { ... })
  for item in list { ... }
  toast.info("text")  toast.error("text")  audio.play(Cue.Pass)
  log.info("text {local.x}")  log.warn("text")  log.error("text")  log.debug("text")   (to the station log)
API calls take time: match await Api.endpoint(args) { Ok(r) => ...  Err(e) => ... }
Values: local.x, global.x, config.x, "text {local.x}", 3, 2.5, true, none, Enum.Value, [a, b], { field: v }
Optional values (T?): x ?? fallback, or match x { Some(v) => ...  None => ... }
Operators: + - * / == != < <= > >= and or not. Keywords such as start, title, type cannot be names.
Only use names listed under "Names in scope".
Reply with the whole new event in one \`\`\`gembarq block and nothing else.`;

/** The names an event can use, with their types: the station's and the app's. */
export function scopeHeader(view: ViewModel, station: string | null): string {
  const lines: string[] = [];
  const st = station ? view.stations.find((s) => s.name === station) : undefined;
  const field = (prefix: string, f: { name: string; typeSrc: string }) => `${prefix}.${f.name}: ${f.typeSrc}`;
  if (st) {
    lines.push(`Screen: ${st.name}`);
    if (st.locals.length) lines.push(`local: ${st.locals.map((f) => field("local", f)).join(", ")}`);
    const widgets = flatWidgets(st.widgets).filter((w) => w.id);
    if (widgets.length) lines.push(`widgets: ${widgets.map((w) => `${w.id} (${w.kind})`).join(", ")}`);
    if (st.behaviors.length) lines.push(`behaviors: ${st.behaviors.map((b) => `${b.name} (${b.kind})`).join(", ")}`);
  }
  if (view.globals.length) lines.push(`global: ${view.globals.map((f) => field("global", f)).join(", ")}`);
  if (view.config.length) lines.push(`config: ${view.config.map((f) => field("config", f)).join(", ")}`);
  if (view.behaviors.length) lines.push(`app behaviors: ${view.behaviors.map((b) => `${b.name} (${b.kind})`).join(", ")}`);
  for (const a of view.apis) lines.push(`api ${a.name}: ${a.endpoints.map((e) => e.src).join("; ")}`);
  for (const e of view.enums) lines.push(`enum ${e.name}: ${e.variants.join(", ")}`);
  for (const t of view.types) lines.push(t.src);
  const others = view.stations.map((s) => s.name).filter((n) => n !== station);
  if (others.length) lines.push(`screens for goto: ${[station, ...others].filter(Boolean).join(", ")}`);
  return lines.join("\n");
}

function flatWidgets(ws: readonly WidgetView[]): WidgetView[] {
  return ws.flatMap((w) => [w, ...flatWidgets(w.children)]);
}

/** The first request for an event. */
export function firstMessages(view: ViewModel, station: string | null, eventCode: string, request: string): ChatMessage[] {
  return [
    { role: "system", content: LANGUAGE_SHEET },
    {
      role: "user",
      content: `Names in scope:\n${scopeHeader(view, station)}\n\nThe event now:\n\`\`\`gembarq\n${eventCode}\n\`\`\`\n\nChange it so that: ${request.trim()}`,
    },
  ];
}

/** The follow-up after the compiler found problems in an answer. */
export function retryMessages(history: readonly ChatMessage[], reply: string, problems: readonly string[]): ChatMessage[] {
  return [
    ...history,
    { role: "assistant", content: reply },
    {
      role: "user",
      content: `The compiler found these problems in your event:\n${problems.map((p) => `- ${p}`).join("\n")}\nReply with the corrected whole event in one \`\`\`gembarq block.`,
    },
  ];
}

/** The code in a reply: the first fenced block, or the whole reply when there is none. */
export function extractCode(reply: string): string {
  const m = /```[a-zA-Z]*\n([\s\S]*?)```/.exec(reply);
  return (m ? m[1]! : reply).replace(/\s+$/, "");
}

/**
 * The event re-indented to sit where the old one was: the first line keeps the original column,
 * and the answer's own indentation is kept relative to its first line.
 */
export function placeEvent(code: string, indent: string): string {
  const lines = code.replace(/\r\n/g, "\n").split("\n");
  while (lines.length && lines[0]!.trim() === "") lines.shift();
  const base = /^\s*/.exec(lines[0] ?? "")![0].length;
  return lines
    .map((l, i) => {
      if (l.trim() === "") return "";
      const strip = Math.min(base, /^\s*/.exec(l)![0].length);
      return (i === 0 ? "" : indent) + l.slice(strip);
    })
    .join("\n");
}

/**
 * The event as a model writes it: the first line at column 0, the rest relative to it. Same as
 * `gembarq-c corpus`, so the helper's prompts look like the training records.
 */
export function eventSource(text: string, span: Span): string {
  const code = text.slice(span.from, span.to);
  const lineStart = text.lastIndexOf("\n", span.from - 1) + 1;
  const indent = text.slice(lineStart, span.from);
  if (indent === "" || indent.trim() !== "") return code;
  return code
    .split("\n")
    .map((l) => (l.startsWith(indent) ? l.slice(indent.length) : l.trimStart()))
    .join("\n");
}

/** The whole text with the event at `span` replaced by `code`. */
export function patchText(text: string, span: Span, code: string): { text: string; span: Span } {
  const lineStart = text.lastIndexOf("\n", span.from - 1) + 1;
  const indent = /^\s*/.exec(text.slice(lineStart, span.from))![0];
  const placed = placeEvent(code, indent);
  return { text: text.slice(0, span.from) + placed + text.slice(span.to), span: { from: span.from, to: span.from + placed.length } };
}

/** Problems to send back: syntax errors anywhere (the answer broke the file) and errors inside the new event. */
export function problemsFor(diags: readonly DiagnosticView[], span: Span, lineOf: (at: number) => number): string[] {
  return diags
    .filter((d) => d.severity === "error" && (d.code === "syntax" || (d.span.from >= span.from && d.span.from <= span.to)))
    .map((d) => {
      const line = lineOf(d.span.from) - lineOf(span.from) + 1;
      return `line ${line} of the event: ${d.message}${d.help ? ` (fix: ${d.help.replace(/`/g, "")})` : ""}`;
    });
}

/** The event that holds `at`, with its station (`null` for app-wide events). */
export function eventAt(view: ViewModel, at: number): { event: EventView; station: string | null } | null {
  for (const s of view.stations) {
    for (const e of s.events) if (e.span.from <= at && at < e.span.to) return { event: e, station: s.name };
  }
  for (const e of view.events) if (e.span.from <= at && at < e.span.to) return { event: e, station: null };
  return null;
}

/** Reads `choices[0].message.content` from an OpenAI-compatible chat response. */
export function replyText(json: unknown): string {
  const c = (json as { choices?: { message?: { content?: unknown } }[] })?.choices?.[0]?.message?.content;
  if (typeof c !== "string") throw new Error("The model server sent an answer Studio cannot read.");
  return c;
}

/** The request body for an OpenAI-compatible `/chat/completions` endpoint. */
export function chatBody(settings: HelperSettings, messages: readonly ChatMessage[]): string {
  return JSON.stringify({ model: settings.model, messages, temperature: 0.2, stream: false });
}

/** A line-based diff for the preview: unchanged, removed and added lines. */
export function lineDiff(before: string, after: string): { kind: "same" | "del" | "add"; text: string }[] {
  const a = before.split("\n");
  const b = after.split("\n");
  const n = a.length;
  const m = b.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  }
  const out: { kind: "same" | "del" | "add"; text: string }[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      out.push({ kind: "same", text: a[i]! });
      i++;
      j++;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) {
      out.push({ kind: "del", text: a[i++]! });
    } else {
      out.push({ kind: "add", text: b[j++]! });
    }
  }
  while (i < n) out.push({ kind: "del", text: a[i++]! });
  while (j < m) out.push({ kind: "add", text: b[j++]! });
  return out;
}

/** One answer from the model and what the compiler said about it. */
export interface HelperAttempt {
  /** The model's raw reply. */
  readonly reply: string;
  /** The event code taken from the reply. */
  readonly code: string;
  /** Readable problems; empty when the compiler accepted it. */
  readonly problems: readonly string[];
}

/** What a helper run ends with. */
export interface HelperResult {
  /** `true` when the last attempt compiled without errors. */
  readonly ok: boolean;
  /** The whole file with the last attempt applied (not yet in the document). */
  readonly text: string;
  /** The new event span within `text`. */
  readonly span: Span;
  readonly attempts: readonly HelperAttempt[];
}

/** Line number (1-based) of an offset. */
export function lineOfOffset(text: string, at: number): number {
  let n = 1;
  for (let i = 0; i < at && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

/**
 * Asks, checks, and asks again with the errors: at most {@link MAX_ATTEMPTS} answers. `check`
 * compiles a whole candidate file and returns its diagnostics.
 */
export async function runHelper(opts: {
  readonly text: string;
  readonly span: Span;
  readonly view: ViewModel;
  readonly station: string | null;
  readonly request: string;
  readonly chat: (messages: readonly ChatMessage[]) => Promise<string>;
  readonly check: (text: string) => Promise<readonly DiagnosticView[]>;
  readonly onAttempt?: (attempt: HelperAttempt, n: number) => void;
  readonly maxAttempts?: number;
}): Promise<HelperResult> {
  const eventCode = eventSource(opts.text, opts.span);
  let messages = firstMessages(opts.view, opts.station, eventCode, opts.request);
  const attempts: HelperAttempt[] = [];
  const max = opts.maxAttempts ?? MAX_ATTEMPTS;
  let last = { text: opts.text, span: opts.span };
  for (let n = 1; n <= max; n++) {
    const reply = await opts.chat(messages);
    const code = extractCode(reply);
    last = patchText(opts.text, opts.span, code);
    const diags = await opts.check(last.text);
    const problems = problemsFor(diags, last.span, (at) => lineOfOffset(last.text, at));
    const attempt = { reply, code, problems };
    attempts.push(attempt);
    opts.onAttempt?.(attempt, n);
    if (problems.length === 0) return { ok: true, ...last, attempts };
    messages = retryMessages(messages, reply, problems);
  }
  return { ok: false, ...last, attempts };
}
