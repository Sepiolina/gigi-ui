<script lang="ts" module>
  /** What the dialog is opened for (A-49). */
  export type ConnectTarget =
    /** A new server, then its first request. */
    | { readonly kind: "server" }
    /** Address, sign-in and waiting time of a server. */
    | { readonly kind: "settings"; readonly api: string }
    /** A request: a new one, or `endpoint` to change it. Without `api`, the author picks the server. */
    | { readonly kind: "request"; readonly api?: string; readonly endpoint?: string; /** An example answer to start with. */ readonly answer?: string };

  export interface Connected {
    readonly api: string;
    /** Missing when only the server was added or changed. */
    readonly endpoint?: string;
  }
</script>

<script lang="ts">
  import { leave } from "./motion.js";
  import { dialog as dialogBox } from "./overlays.js";
  import { onMount, tick, untrack } from "svelte";
  import type { EditCommand, EndpointView, ViewModel } from "@gembarq/ir-types/edit";
  import { typeWords } from "../model/complete.js";
  import {
    addressWords, formWait, hasBody, METHODS, nameFromPath, newRequest, newServer, pathNames, planRequest, requestForm, requestProblems,
    serverCommand, serverForm, serverProblems, VALUE_TYPES, valueTypes, waitOf, waitWords, type Content, type Method, type RequestForm, type RequestPlan, type ServerForm, type ValueRow,
  } from "../model/connections.js";
  import { nameWords } from "../model/catalog.js";
  import { parseSample, type SampleTypes } from "../model/sample-types.js";
  import HelpTip from "./HelpTip.svelte";
  import Icon from "./Icon.svelte";

  /**
   * Connects an app to a server without code (A-49): the server's address, sign-in and waiting
   * time, then a request described by its path and a pasted sample answer. The types, the mock
   * answer and the declarations are written for the author.
   */
  interface Props {
    view: ViewModel;
    target: ConnectTarget;
    /** Sends a command; resolves to an error message or `null`. `view` shows the change then. */
    run: (cmd: EditCommand) => Promise<string | null>;
    /** Gives the pasted answer to the preview (`key` = `Api.request`). */
    onSample: (key: string, value: unknown) => Promise<void>;
    /** Asks the test server for an example answer (A-52). */
    onTry?: ((api: string, endpoint: EndpointView, use: (answer: string) => void) => void) | undefined;
    /** Picks requests from the server's OpenAPI file instead (A-52). */
    onImport?: ((api: string) => void) | undefined;
    /** What the last button of a new request says ("Add request"). */
    finish?: string;
    /** `null` when nothing was added. */
    onDone: (made: Connected | null) => void;
  }

  let { view, target, run, onSample, onTry, onImport, finish = "Add request", onDone }: Props = $props();
  const uid = $props.id();

  // The dialog keeps what it was opened for.
  // svelte-ignore state_referenced_locally
  const opened = target;
  const editing = opened.kind === "request" ? opened.endpoint : undefined;
  let step = $state<"server" | "request">(opened.kind === "server" || opened.kind === "settings" ? "server" : "request");
  let apiName = $state(untrack(() => (opened.kind === "server" ? "" : (opened.api ?? view.apis[0]?.name ?? ""))));
  const api = $derived(view.apis.find((a) => a.name === apiName) ?? null);
  const endpoint = $derived(editing ? api?.endpoints.find((e) => e.name === editing) : undefined);
  /** A server added on the way: Cancel on the second page keeps it. */
  let added = $state<string | null>(null);

  let server = $state<ServerForm>(untrack(() => (opened.kind === "settings" && api ? serverForm(view, api) : newServer(view))));
  let signIn = $state(untrack(() => server.profile !== ""));
  let request = $state<RequestForm>(untrack(() => (endpoint ? (requestForm(endpoint) ?? newRequest()) : newRequest())));
  if (opened.kind === "request" && opened.answer !== undefined) untrack(() => (request.answer = { kind: "sample", text: opened.answer! }));
  /** The name follows the path until the author types one. */
  let named = editing !== undefined;
  /** A change leaves empty fields out until the author says otherwise. */
  let chosen = editing !== undefined;
  const apiLeavesOut = $derived(api?.settings.some((s) => s.name === "omit_none" && s.exprSrc.trim() === "true") ?? false);
  const kinds = $derived(valueTypes(view));

  let tried = $state(false);
  let touched = $state<Record<string, boolean>>({});
  let busy = $state(false);
  let error = $state<string | null>(null);
  let dialog = $state<HTMLElement | undefined>(undefined);

  const sent = $derived<ServerForm>({ ...server, profile: signIn ? server.profile : "" });
  const serverBad = $derived.by(() => {
    const p = serverProblems(sent, view, opened.kind === "settings");
    if (signIn && sent.profile === "") p.profile = "Name the sign-in, such as erp.";
    return p;
  });
  const requestBad = $derived(requestProblems(request, api, editing));
  const plan = $derived.by((): RequestPlan | null => (step === "request" && api ? planRequest($state.snapshot(request) as RequestForm, view, api, endpoint) : null));
  const wait = $derived.by(() => {
    if (step === "server") return formWait(sent);
    const ep = plan?.command.kind === "upsert_endpoint" ? plan.command.endpoint : null;
    return api && ep ? waitOf(api, { ...ep, settings: ep.settings ?? [] } as never) : null;
  });

  const title = $derived(
    step === "server" ? (opened.kind === "settings" ? `Change ${opened.api}` : "Connect to a server") : editing ? `Change the request “${nameWords(editing)}”` : "Describe a request",
  );
  const bad = (p: Record<string, string | undefined>, k: string): string | undefined => (tried || touched[k] ? p[k] : undefined);
  const touch = (k: string) => () => (touched[k] = true);

  /** `address` + path, so the author sees the whole address of the request. */
  const front = $derived(api ? addressWords(view, api).replace(/, unless.*$/, "") : "");

  /** Types the app already has, for "what is sent" and "what comes back". */
  function typeOptions(now: Content): { src: string; label: string }[] {
    const out = view.types.flatMap((t) => [{ src: t.name, label: t.name }, { src: `List<${t.name}>`, label: `List of ${t.name}` }]);
    if (now.kind === "type" && !out.some((o) => o.src === now.src)) out.unshift({ src: now.src, label: typeWords(now.src) });
    return out;
  }

  function setContent(which: "body" | "answer", v: string): void {
    request[which] = v === "sample" ? { kind: "sample", text: "" } : v === "none" ? { kind: "none" } : { kind: "type", src: v.slice(5) };
  }

  async function goTo(next: "server" | "request"): Promise<void> {
    step = next;
    tried = false;
    touched = {};
    error = null;
    await tick();
    focusFirst();
  }

  async function submit(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (busy) return;
    tried = true;
    error = null;
    if (Object.keys(step === "server" ? serverBad : requestBad).length) {
      await tick();
      dialog?.querySelector<HTMLElement>("[aria-invalid='true']")?.focus();
      return;
    }
    busy = true;
    try {
      if (step === "server") await saveServer();
      else await saveRequest();
    } finally {
      busy = false;
    }
  }

  async function saveServer(): Promise<void> {
    const existing = opened.kind === "settings" ? (api ?? undefined) : undefined;
    const cmd = serverCommand($state.snapshot(sent) as ServerForm, view, existing);
    error = cmd ? await run(cmd) : null;
    if (error) return;
    if (existing) {
      onDone({ api: existing.name });
      return;
    }
    added = apiName = server.name.trim();
    await goTo("request");
  }

  async function saveRequest(): Promise<void> {
    const p = plan;
    if (!p || !api) return;
    const made = { api: api.name, endpoint: request.name.trim() };
    // Changing the name renames it everywhere first; the rest follows.
    if (endpoint && made.endpoint !== endpoint.name) {
      error = await run({ kind: "rename_symbol", symbol: { node: endpoint.node }, newName: made.endpoint });
      if (error) return;
      const now = view.apis.find((a) => a.name === made.api);
      const ep = now?.endpoints.find((x) => x.name === made.endpoint);
      if (now && ep) error = await run(planRequest($state.snapshot(request) as RequestForm, view, now, ep).command);
    } else {
      error = await run(p.command);
    }
    if (error) return;
    if (p.sample) await onSample(`${made.api}.${made.endpoint}`, p.sample.value);
    onDone(made);
  }

  /** The request as filled in so far, to ask the test server for an example (reads only). */
  function tryIt(): void {
    if (!api) return;
    touched.path = true;
    if (requestBad.path) return;
    const node = api.node;
    const row = (kind: string) => (q: ValueRow) => ({ name: q.name.trim(), typeSrc: `${q.type}${q.optional ? "?" : ""}`, kind });
    const named = (q: ValueRow): boolean => q.name.trim() !== "";
    const params = [
      ...pathNames(request.path).map((n) => ({ name: n, typeSrc: request.pathTypes[n] ?? "String" })),
      ...request.query.filter(named).map(row("query")),
      ...request.headers.filter(named).map(row("header")),
    ];
    const ep = { name: request.name.trim() || "request", method: "GET", path: request.path, params, responseSrc: "Json", settings: [], node, span: api.span } as unknown as EndpointView;
    onTry?.(api.name, ep, (answer) => (request.answer = { kind: "sample", text: answer }));
  }

  function cancel(): void {
    onDone(added ? { api: added } : null);
  }

  const FOCUSABLE = "input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])";
  function focusFirst(): void {
    dialog?.querySelector<HTMLElement>("form input, form select, form textarea")?.focus();
  }
  onMount(focusFirst);

  function onKeydown(e: KeyboardEvent): void {
    // The Event Sheet and its step panel have keys of their own.
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      cancel();
    } else if (e.key === "Tab" && dialog) {
      const items = [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)];
      const i = items.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i + 1) % items.length;
      e.preventDefault();
      items[next]?.focus();
    }
  }
</script>

{#snippet problem(k: string, text: string | undefined)}
  {#if text}<p id="{uid}-{k}" class="field-error" role="alert">{text}</p>{/if}
{/snippet}

{#snippet found(t: SampleTypes, verb: string)}
  <div class="sample-found">
    <p><Icon name="check" size={14} /> <span>{verb} <b>{typeWords(t.typeSrc)}</b>{t.decls.length === 0 && t.fields.length ? ", a type the app already has" : ""}{t.fields.length ? ":" : "."}</span></p>
    {#if t.fields.length}
      <ul>
        {#each t.fields as f (f.name)}<li><b>{nameWords(f.name)}</b> <span class="muted">{typeWords(f.ty)}</span></li>{/each}
      </ul>
    {/if}
    {#each t.notes as n (n)}<p class="muted small">{n}</p>{/each}
  </div>
{/snippet}

{#snippet values(which: "query" | "headers", label: string, addLabel: string, example: string)}
  {@const what = which === "query" ? "Value" : "Header"}
  {@const wrong = bad(requestBad, which)}
  {#if request[which].length}
    <fieldset>
      <legend>{label}</legend>
      {#each request[which] as q, i (i)}
        <div class="query-row">
          <input aria-label="{what} {i + 1} name on the server" placeholder={example} bind:value={q.name} aria-invalid={wrong !== undefined} aria-describedby="{uid}-{which}" onblur={touch(which)} spellcheck="false" />
          <select aria-label="{what} {i + 1} kind" bind:value={q.type}>
            {#each kinds as t (t.src)}<option value={t.src}>{t.label}</option>{/each}
            {#if !kinds.some((t) => t.src === q.type)}<option value={q.type}>{typeWords(q.type)}</option>{/if}
          </select>
          <label><input type="checkbox" bind:checked={q.optional} /> can be left out</label>
          <button type="button" class="icon-btn small" aria-label="Remove {what.toLowerCase()} {i + 1}" title="Remove" onclick={() => request[which].splice(i, 1)}><Icon name="close" size={13} /></button>
        </div>
      {/each}
      {@render problem(which, wrong)}
    </fieldset>
  {/if}
  <button type="button" class="link-btn add-value" onclick={() => request[which].push({ name: "", type: "String", optional: false })}><Icon name="plus" size={12} /> {addLabel}</button>
{/snippet}

{#snippet content(which: "body" | "answer", label: string, pasteLabel: string, help: string, noneLabel: string, types: SampleTypes | null, verb: string)}
  {@const now = request[which]}
  <fieldset>
    <legend>{label}</legend>
    <select aria-label={label} value={now.kind === "type" ? `type:${now.src}` : now.kind} onchange={(e) => setContent(which, e.currentTarget.value)}>
      <option value="sample">Paste an example</option>
      <option value="none">{noneLabel}</option>
      {#each typeOptions(now) as o (o.src)}<option value="type:{o.src}">{o.label}</option>{/each}
    </select>
    {#if now.kind === "sample"}
      {@const wrong = now.text.trim() || tried ? requestBad[which] : undefined}
      <label>
        {pasteLabel}
        <textarea
          class="mono sample"
          rows="6"
          spellcheck="false"
          placeholder={'{\n  "serialNo": "SN-0001",\n  "status": "OK"\n}'}
          aria-invalid={wrong !== undefined}
          aria-describedby="{uid}-{which}-help{wrong ? ` ${uid}-${which}` : ''}"
          value={now.text}
          oninput={(e) => (request[which] = { kind: "sample", text: e.currentTarget.value })}
        ></textarea>
      </label>
      <p id="{uid}-{which}-help" class="muted small">{help}</p>
      {#if which === "answer" && request.method === "GET" && onTry}<button type="button" class="link-btn add-value" onclick={tryIt}><Icon name="play" size={12} /> Get one from a test server…</button>{/if}
      {@render problem(which, wrong)}
      {#if types && parseSample(now.text).ok}{@render found(types, verb)}{/if}
    {/if}
  </fieldset>
{/snippet}

<div class="modal-backdrop" role="presentation" out:leave|global>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div class="modal connect" role="dialog" tabindex="-1" aria-modal="true" aria-labelledby="{uid}-title" use:dialogBox={{ onClose: cancel }} bind:this={dialog} onkeydown={onKeydown}>
    <header>
      <h3 id="{uid}-title">{title}</h3>
      {#if opened.kind === "server" || added}<span class="muted small">Step {step === "server" ? 1 : 2} of 2</span>{/if}
    </header>
    <form onsubmit={submit} novalidate>
      {#if step === "server"}
        {#if opened.kind !== "settings"}
          <label>
            Name in this app
            <input bind:value={server.name} aria-invalid={bad(serverBad, "name") !== undefined} aria-describedby="{uid}-name" onblur={touch("name")} maxlength="40" spellcheck="false" />
          </label>
          {@render problem("name", bad(serverBad, "name"))}
        {/if}
        {#if server.address !== null}
          <label>
            Address
            <input bind:value={server.address} placeholder="http://erp.local:8080" aria-invalid={bad(serverBad, "address") !== undefined} aria-describedby="{uid}-address" onblur={touch("address")} spellcheck="false" />
          </label>
          {@render problem("address", bad(serverBad, "address"))}
          <label><input type="checkbox" bind:checked={server.perPc} /> Each PC can use its own address</label>
        {:else}
          <p class="muted">The address is worked out in code. Change it in the Code view.</p>
        {/if}
        {#if server.profile !== null}
          <label><input type="checkbox" bind:checked={signIn} /> The server asks for a key</label>
          {#if signIn}
            <label>
              Name of the sign-in
              <input bind:value={server.profile} placeholder="erp" aria-invalid={bad(serverBad, "profile") !== undefined} aria-describedby="{uid}-profile {uid}-profile-help" onblur={touch("profile")} spellcheck="false" />
            </label>
            {@render problem("profile", bad(serverBad, "profile"))}
            <p id="{uid}-profile-help" class="muted small">The key itself is set on each PC and never goes into the app. The Inspector shows what to write there.</p>
          {/if}
        {:else}
          <p class="muted">Sign-in is worked out in code. Change it in the Code view.</p>
        {/if}
        <fieldset>
          <legend>If the server is slow</legend>
          <div class="wait-row">
            {#if server.timeout !== null}
              <label>
                Seconds to wait for an answer
                <input inputmode="decimal" bind:value={server.timeout} aria-invalid={bad(serverBad, "timeout") !== undefined} aria-describedby="{uid}-timeout" onblur={touch("timeout")} />
              </label>
            {/if}
            {#if server.retries !== null}
              <label>
                Times to try again
                <input inputmode="numeric" bind:value={server.retries} aria-invalid={bad(serverBad, "retries") !== undefined} aria-describedby="{uid}-retries" onblur={touch("retries")} />
              </label>
            {/if}
          </div>
          {@render problem("timeout", bad(serverBad, "timeout"))}
          {@render problem("retries", bad(serverBad, "retries"))}
          {#if server.timeout === null || server.retries === null}<p class="muted small">Some of this is worked out in code. Change it in the Code view.</p>{/if}
          {#if wait !== null}
            <p class="longest-wait">An operator waits at most <b>{waitWords(wait)}</b>.</p>
            {#if Number(server.retries) > 0}<p class="muted small">Only requests that are safe to send twice are tried again, such as reading.</p>{/if}
          {/if}
        </fieldset>
      {:else}
        {#if onImport && !editing && api}
          <p class="muted small">Does the server have an OpenAPI file? <button type="button" class="link-btn" onclick={() => onImport(api.name)}>Pick requests from it…</button></p>
        {/if}
        {#if opened.kind === "request" && !opened.api && view.apis.length}
          <label>
            Server
            <select value={apiName} onchange={(e) => { if (e.currentTarget.value) apiName = e.currentTarget.value; else void goTo("server"); }}>
              {#each view.apis as a (a.name)}<option value={a.name}>{a.name}</option>{/each}
              <option value="">A new server…</option>
            </select>
          </label>
        {/if}
        <label>
          What it does
          <select value={request.method} onchange={(e) => { request.method = e.currentTarget.value as Method; if (!chosen) request.leaveOut = request.method === "PATCH"; if (!named) request.name = nameFromPath(request.path, request.method); }}>
            {#each METHODS as m (m.id)}<option value={m.id}>{m.label} ({m.hint})</option>{/each}
          </select>
        </label>
        <label>
          Path
          <input
            class="mono"
            value={request.path}
            placeholder="/items/{'{serial}'}"
            aria-invalid={bad(requestBad, "path") !== undefined}
            aria-describedby="{uid}-path {uid}-path-help"
            onblur={touch("path")}
            oninput={(e) => { request.path = e.currentTarget.value.trim(); if (!named) request.name = nameFromPath(request.path, request.method); }}
            spellcheck="false"
          />
        </label>
        {@render problem("path", bad(requestBad, "path"))}
        <p id="{uid}-path-help" class="muted small">{#if /^https?:/.test(front)}Asks <code>{front}{request.path}</code>.{" "}{/if}Write a changing part in braces: <code>/items/{"{serial}"}</code>.</p>
        {#each pathNames(request.path) as p (p)}
          <label class="path-type">
            <span><b>{nameWords(p)}</b> is</span>
            <select value={request.pathTypes[p] ?? "String"} onchange={(e) => (request.pathTypes[p] = e.currentTarget.value)}>
              {#each VALUE_TYPES as t (t.src)}<option value={t.src}>{t.label}</option>{/each}
              {#if request.pathTypes[p] && !VALUE_TYPES.some((t) => t.src === request.pathTypes[p])}<option value={request.pathTypes[p]}>{typeWords(request.pathTypes[p]!)}</option>{/if}
            </select>
          </label>
        {/each}
        <label>
          Name in this app
          <input value={request.name} aria-invalid={bad(requestBad, "name") !== undefined} aria-describedby="{uid}-name" onblur={touch("name")} oninput={(e) => { request.name = e.currentTarget.value; named = request.name !== ""; }} maxlength="40" spellcheck="false" />
        </label>
        {@render problem("name", bad(requestBad, "name"))}

        {@render values("query", "Values after ?", "Add a value after ?", "page")}
        {@render values("headers", "Values in headers", "Add a header", "If-Match")}

        {#if hasBody(request.method)}
          {@render content("body", "What the app sends", "Example of what is sent (JSON)", "Studio makes a field to fill in for each value.", "Nothing", plan?.body ?? null, "Sends")}
          {#if request.body.kind !== "none" && !apiLeavesOut}
            <div class="with-help">
              <label><input type="checkbox" checked={request.leaveOut} onchange={(e) => { request.leaveOut = e.currentTarget.checked; chosen = true; }} /> Leave out empty fields</label>
              <HelpTip topic="leaving out empty fields" text="A field without a value is not sent at all. Most servers then keep what they have. Without this, the app sends null, which many servers read as “clear it”." />
            </div>
          {/if}
        {/if}

        {@render content("answer", "What the server answers", "Example answer (JSON)", "Copy one real answer. Studio reads the fields from it, and Preview answers with it. It is saved next to the app, so replace private data first.", "Nothing, only that it worked", plan?.answer ?? null, "Answers with")}

        {#if request.method === "POST" || request.method === "PATCH"}
          <div class="with-help">
            <label><input type="checkbox" bind:checked={request.twice} /> Safe to send twice</label>
            <HelpTip topic="safe to send twice" text="Turn this on only if the server ignores a repeat of the same request. A failed try is then sent again." />
          </div>
        {/if}
        {#if wait !== null}<p class="longest-wait">An operator waits at most <b>{waitWords(wait)}</b> for this.</p>{/if}
      {/if}
      {#if error}<p class="field-error" role="alert">{error}</p>{/if}
      <div class="actions">
        <button type="button" onclick={cancel}>{added ? "Later" : "Cancel"}</button>
        <button type="submit" class="primary" disabled={busy}>
          {step === "server" ? (opened.kind === "settings" ? "Save" : "Next: a request") : editing ? "Save" : finish}
        </button>
      </div>
    </form>
  </div>
</div>
