<script lang="ts" module>
  import { tr } from "../i18n/index.js";
  import Words from "./Words.svelte";
  import type { SendStep } from "../model/send.js";

  export interface Connected {
    readonly api: string;
    /** Missing when only the server was added or changed. */
    readonly endpoint?: string;
    /** How the step in the event starts, when the window was opened from one (A-65). */
    readonly step?: SendStep;
  }
</script>

<script lang="ts">
  import type { ConnectTarget } from "./connect-target.js";
  import { fold, leave } from "./motion.js";
  import { dialog as dialogBox } from "./overlays.js";
  import { onMount, tick, untrack } from "svelte";
  import type { ApiView, EditCommand, EndpointView, ViewModel } from "@gembarq/ir-types/edit";
  import { typeWords } from "../model/complete.js";
  import {
    addressWords, formWait, hasBody, METHODS, nameFromPath, newRequest, newServer, ownName, pathNames, planRequest, requestForm, requestProblems,
    serverCommand, serverForm, serverProblems, VALUE_TYPES, valueTypes, waitOf, waitWords, type Content, type Method, type RequestForm, type RequestPlan, type ServerForm, type ValueRow,
  } from "../model/connections.js";
  import { nameWords } from "../model/catalog.js";
  import { knownTypes, parseSample, snakeName, type SampleTypes } from "../model/sample-types.js";
  import { addressOf, changingPart, exampleValues, keptField, METHOD_WORDS, nameForServer, readAddress, sendProblem, serverAt, thenChoices } from "../model/send.js";
  import HelpTip from "./HelpTip.svelte";
  import Icon from "./Icon.svelte";

  /**
   * Sends a request without code (A-49, A-65): the author pastes an address and an example answer.
   * Studio finds the server the address belongs to or makes a new one, and writes the types, the
   * mock answer and the declarations. A second page has a server's sign-in and waiting time.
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
    /**
     * Set when the request goes into an event: the names of the screen's values, or `null` where
     * no screen can keep the answer.
     */
    sheet?: { readonly locals: readonly string[] | null } | undefined;
    /** `null` when nothing was added. */
    onDone: (made: Connected | null) => void;
  }

  let { view, target, run, onSample, onTry, onImport, sheet, onDone }: Props = $props();
  const uid = $props.id();

  // The dialog keeps what it was opened for.
  // svelte-ignore state_referenced_locally
  const opened = target;
  const editing = opened.kind === "request" ? opened.endpoint : undefined;
  let step = $state<"server" | "request">(opened.kind === "server" || opened.kind === "settings" ? "server" : "request");
  /** The server that is picked; empty = a new one. */
  let picked = $state(untrack(() => (opened.kind === "server" ? "" : (opened.api ?? view.apis[0]?.name ?? ""))));
  /** The server whose own page is open to change it. */
  let settingsOf = $state<string | null>(opened.kind === "settings" ? opened.api : null);
  const byName = (name: string | null): ApiView | null => view.apis.find((a) => a.name === name) ?? null;
  /** A server added on the way: Cancel on the second page keeps it. */
  let added = $state<string | null>(null);

  let server = $state<ServerForm>(untrack(() => (settingsOf ? serverForm(view, byName(settingsOf)!) : newServer(view))));
  let signIn = $state(untrack(() => server.profile !== ""));
  /** The name of a new server follows its address until the author types one. */
  let serverNamed = $state(false);
  const endpoint = $derived(editing ? byName(picked)?.endpoints.find((e) => e.name === editing) : undefined);
  let request = $state<RequestForm>(untrack(() => (endpoint ? (requestForm(endpoint) ?? newRequest()) : newRequest())));
  if (opened.kind === "request" && opened.answer !== undefined) untrack(() => (request.answer = { kind: "sample", text: opened.answer! }));
  /** The name follows the address until the author types one. */
  let named = $state(editing !== undefined);
  /** A change leaves empty fields out until the author says otherwise. */
  let chosen = editing !== undefined;

  // --- The address: a full one, or a path on the picked server (A-65) ---
  let typed = $state(untrack(() => (editing ? request.path : "")));
  const address = $derived(readAddress(typed));
  const hit = $derived(serverAt(view, address));
  /** The server the request goes to, `null` while it is a new one. */
  const api = $derived(editing || address.server === null ? byName(picked) : (hit?.api ?? null));
  const making = $derived(step === "request" && !editing && !api);
  const path = $derived(editing && address.server === null ? typed.trim() : (hit?.path ?? address.path));
  const part = $derived(changingPart(path));
  /** What stood for a changing part in the pasted address: `order_id` → `WO-1001`. */
  let partExamples = $state<Record<string, string>>({});
  const autoName = $derived.by(() => {
    const plain = nameFromPath(path, request.method) || { GET: "read", POST: "send", PUT: "save", PATCH: "change", DELETE: "remove" }[request.method];
    return ownName(plain, new Set((api?.endpoints ?? []).map((e) => e.name)));
  });
  const newServerName = $derived(serverNamed ? server.name : address.server ? nameForServer(address.server, view) : server.name);
  const newServerForm = $derived<ServerForm>({ ...server, name: newServerName, address: address.server ?? "", profile: signIn ? server.profile || snakeName(newServerName) : "" });
  /** The request with what the address says. */
  const full = $derived<RequestForm>({
    ...($state.snapshot(request) as RequestForm),
    name: named ? request.name : autoName,
    path,
    query: [...($state.snapshot(request.query) as ValueRow[]), ...address.query.filter((q) => !request.query.some((x) => x.name.trim() === q.name))],
  });
  /** What a new server will be, so that the request can be read before it is there. */
  const standIn = $derived<ApiView>({ name: newServerName, endpoints: [], settings: [], node: { path: "" }, span: { from: 0, to: 0 } } as unknown as ApiView);

  const apiLeavesOut = $derived(api?.settings.some((s) => s.name === "omit_none" && s.exprSrc.trim() === "true") ?? false);
  const kinds = $derived(valueTypes(view));

  let tried = $state(false);
  let touched = $state<Record<string, boolean>>({});
  let busy = $state(false);
  let error = $state<string | null>(null);
  let dialog = $state<HTMLElement | undefined>(undefined);

  const sent = $derived<ServerForm>({ ...server, profile: signIn ? server.profile : "" });
  const serverBad = $derived.by(() => {
    const p = serverProblems(sent, view, settingsOf !== null);
    if (signIn && sent.profile === "") p.profile = tr("Name the sign-in, such as erp.");
    return p;
  });
  const requestBad = $derived.by((): Record<string, string | undefined> => {
    const p: Record<string, string | undefined> = requestProblems(full, api, editing);
    const front = editing && address.server !== null ? (api && addressOf(view, api)) : null;
    const wrong = editing
      ? address.server !== null && hit?.api !== api
        ? front ? tr("This request belongs to {1}. Type its path, or an address that starts with {2}.", picked, front) : tr("This request belongs to {1}. Type its path.", picked)
        : null
      : sendProblem(typed, api !== null);
    if (wrong) p.path = wrong;
    if (making && !wrong) {
      const s = serverProblems(newServerForm, view);
      if (s.name) p.server = s.name;
      if (s.address) p.path = s.address;
      if (s.profile) p.profile = s.profile;
    }
    return Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined));
  });
  const plan = $derived.by((): RequestPlan | null => (step === "request" ? planRequest(full, view, api ?? standIn, endpoint) : null));
  const wait = $derived.by(() => {
    if (step === "server") return formWait(sent);
    const ep = plan?.command.kind === "upsert_endpoint" ? plan.command.endpoint : null;
    return api && ep ? waitOf(api, { ...ep, settings: ep.settings ?? [] } as never) : null;
  });

  // --- What the event does with the answer ---
  const answer = $derived.by((): SampleTypes | null => {
    if (request.answer.kind !== "type") return plan?.answer ?? null;
    const src = request.answer.src;
    return { typeSrc: src, decls: [], notes: [], fields: knownTypes(view).get(/^(?:List<)?(\w+)/.exec(src)?.[1] ?? "") ?? [] };
  });
  /** The texts of the answer, one of which can say whether it worked. */
  const textFields = $derived((answer && !answer.typeSrc.startsWith("List<") ? answer.fields : []).filter((f) => /^String\??$/.test(f.ty)).map((f) => f.name));
  const thens = $derived(thenChoices(answer, !!sheet?.locals));
  let thenId = $state<string | null>(null);
  const then = $derived((thens.find((t) => t.id === thenId) ?? thens[0]!).then);
  const kept = $derived(answer ? keptField(then, full.name, answer, new Set(sheet?.locals ?? [])) : null);

  let more = $state(false);
  /** Anything in the folded part that needs attention opens it. */
  const moreBad = $derived(["name", "headers"].some((k) => requestBad[k]));

  const title = $derived(step === "server" ? (settingsOf ? tr("Change {1}", settingsOf) : tr("Connect to a server")) : editing ? tr("Change the request “{1}”", nameWords(editing)) : tr("Send a request"));
  const bad = (p: Record<string, string | undefined>, k: string): string | undefined => (tried || touched[k] ? p[k] : undefined);
  const touch = (k: string) => () => (touched[k] = true);

  /** `address` + path, so the author sees the whole address of the request. */
  const front = $derived(api ? addressWords(view, api).replace(/, unless.*$/, "") : "");

  /** Types the app already has, for "what is sent" and "what comes back". */
  function typeOptions(now: Content): { src: string; label: string }[] {
    const out = view.types.flatMap((t) => [{ src: t.name, label: t.name }, { src: `List<${t.name}>`, label: tr("List of {1}", t.name) }]);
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

  /** Address, sign-in and waiting time of the request's server, and back again. */
  function changeServer(name: string): void {
    settingsOf = name;
    server = serverForm(view, byName(name)!);
    signIn = server.profile !== "";
    void goTo("server");
  }

  /**
   * Puts a pasted address in its places: the server, the path and the values after ?. Not when a
   * press on a button takes the focus away: the button would move from under the pointer.
   */
  function sortOut(): void {
    if (address.query.length) request.query = full.query;
    if (!editing && hit) picked = hit.api.name;
    if (hit && hit.api === api) typed = hit.path;
    else if (address.query.length) typed = typed.trim().split("?")[0]!;
  }

  function pickServer(name: string): void {
    if (name && address.server !== null) typed = hit?.path ?? address.path;
    if (!name && address.server === null) typed = "http://";
    picked = name;
  }

  /** `/orders/WO-1001` → `/orders/{order_id}`, with `WO-1001` as the value to start with. */
  function makeChanging(): void {
    sortOut();
    if (!part) return;
    partExamples[part.name] = part.text;
    if (/^\d{1,15}$/.test(part.text) && !/^0\d/.test(part.text)) request.pathTypes[part.name] = "Int";
    typed = `${typed.trim().slice(0, typed.trim().length - path.length)}${part.path}`;
  }

  async function submit(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (busy) return;
    tried = true;
    error = null;
    if (step === "request") sortOut();
    if (Object.keys(step === "server" ? serverBad : requestBad).length) {
      if (step === "request" && moreBad) more = true;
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
    const existing = byName(settingsOf) ?? undefined;
    const cmd = serverCommand($state.snapshot(sent) as ServerForm, view, existing);
    error = cmd ? await run(cmd) : null;
    if (error) return;
    if (existing && opened.kind === "settings") {
      onDone({ api: existing.name });
      return;
    }
    if (!existing) added = picked = server.name.trim();
    settingsOf = null;
    server = newServer(view);
    signIn = false;
    await goTo("request");
  }

  async function saveRequest(): Promise<void> {
    if (making) {
      const name = newServerName.trim();
      const cmd = serverCommand($state.snapshot(newServerForm) as ServerForm, view);
      error = cmd ? await run(cmd) : null;
      if (error) return;
      await tick();
      picked = added = name;
      typed = path;
    }
    const f = full;
    const to = byName(picked);
    if (!to) return;
    const p = planRequest(f, view, to, endpoint);
    const made = { api: to.name, endpoint: f.name.trim() };
    // Read before the view changes: the types the answer needs are the app's own afterwards.
    const spec = p.command.kind === "upsert_endpoint" ? p.command.endpoint : null;
    const stepInfo: SendStep = { then, keep: kept, values: exampleValues(f, (spec?.params ?? []) as { name: string; wire?: string }[], partExamples) };
    // Changing the name renames it everywhere first; the rest follows.
    if (endpoint && made.endpoint !== endpoint.name) {
      error = await run({ kind: "rename_symbol", symbol: { node: endpoint.node }, newName: made.endpoint });
      if (error) return;
      const now = byName(made.api);
      const ep = now?.endpoints.find((x) => x.name === made.endpoint);
      if (now && ep) error = await run(planRequest(f, view, now, ep).command);
    } else {
      error = await run(p.command);
    }
    if (error) return;
    if (p.sample) await onSample(`${made.api}.${made.endpoint}`, p.sample.value);
    onDone({ ...made, ...(sheet ? { step: stepInfo } : {}) });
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
      ...pathNames(path).map((n) => ({ name: n, typeSrc: request.pathTypes[n] ?? "String" })),
      ...full.query.filter(named).map(row("query")),
      ...request.headers.filter(named).map(row("header")),
    ];
    const ep = { name: full.name.trim() || "request", method: "GET", path, params, responseSrc: "Json", settings: [], node, span: api.span } as unknown as EndpointView;
    onTry?.(api.name, ep, (answer) => (request.answer = { kind: "sample", text: answer }));
  }

  function cancel(): void {
    if (step === "server" && settingsOf && opened.kind !== "settings") {
      settingsOf = null;
      void goTo("request");
    } else onDone(added ? { api: added } : null);
  }

  const FOCUSABLE = "input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled])";
  function focusFirst(): void {
    dialog?.querySelector<HTMLElement>(step === "request" ? ".address-row input" : "form input, form select, form textarea")?.focus();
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
    <p><Icon name="check" size={14} /> <span>{verb} <b>{typeWords(t.typeSrc)}</b>{t.decls.length === 0 && t.fields.length ? tr(", a type the app already has") : ""}{t.fields.length ? ":" : "."}</span></p>
    {#if t.fields.length}
      <ul>
        {#each t.fields as f (f.name)}<li><b>{nameWords(f.name)}</b> <span class="muted">{typeWords(f.ty)}</span></li>{/each}
      </ul>
    {/if}
    {#each t.notes as n (n)}<p class="muted small">{n}</p>{/each}
  </div>
{/snippet}

{#snippet values(which: "query" | "headers", label: string, example: string)}
  {@const what = which === "query" ? tr("Value") : tr("Header")}
  {@const wrong = bad(requestBad, which)}
  {#if request[which].length}
    <fieldset>
      <legend>{label}</legend>
      {#each request[which] as q, i (i)}
        <div class="query-row">
          <input aria-label={tr("{1} {2} name on the server", what, i + 1)} placeholder={example} bind:value={q.name} aria-invalid={wrong !== undefined} aria-describedby="{uid}-{which}" onblur={touch(which)} spellcheck="false" />
          <select aria-label={tr("{1} {2} kind", what, i + 1)} bind:value={q.type}>
            {#each kinds as t (t.src)}<option value={t.src}>{t.label}</option>{/each}
            {#if !kinds.some((t) => t.src === q.type)}<option value={q.type}>{typeWords(q.type)}</option>{/if}
          </select>
          <label><input type="checkbox" bind:checked={q.optional} /> {tr("can be left out")}</label>
          <button type="button" class="icon-btn small" aria-label={tr("Remove {1} {2}", what.toLowerCase(), i + 1)} title={tr("Remove")} onclick={() => request[which].splice(i, 1)}><Icon name="close" size={13} /></button>
        </div>
      {/each}
      {@render problem(which, wrong)}
    </fieldset>
  {/if}
{/snippet}

{#snippet addValue(which: "query" | "headers", label: string)}
  <button type="button" class="link-btn add-value" onclick={() => request[which].push({ name: "", type: "String", optional: false })}><Icon name="plus" size={12} /> {label}</button>
{/snippet}

{#snippet content(which: "body" | "answer", label: string, help: string, noneLabel: string, types: SampleTypes | null, verb: string)}
  {@const now = request[which]}
  {@const options = typeOptions(now)}
  <fieldset class="content">
    <legend>{label}</legend>
    {#if editing || more || now.kind !== "sample"}
      <select aria-label={tr("{1}: how", label)} value={now.kind === "type" ? `type:${now.src}` : now.kind} onchange={(e) => setContent(which, e.currentTarget.value)}>
        <option value="sample">{tr("Paste an example")}</option>
        <option value="none">{noneLabel}</option>
        {#each options as o (o.src)}<option value="type:{o.src}">{o.label}</option>{/each}
      </select>
    {/if}
    {#if now.kind === "sample"}
      {@const wrong = now.text.trim() || tried ? requestBad[which] : undefined}
      <textarea
        class="mono sample"
        rows={now.text.trim() ? 6 : 3}
        spellcheck="false"
        aria-label={tr("{1} (JSON)", label)}
        placeholder={which === "body" ? '{ "serialNo": "SN-0001", "quantity": 2 }' : '{ "serialNo": "SN-0001", "status": "OK" }'}
        aria-invalid={wrong !== undefined}
        aria-describedby="{uid}-{which}-help{wrong ? ` ${uid}-${which}` : ''}"
        value={now.text}
        oninput={(e) => (request[which] = { kind: "sample", text: e.currentTarget.value })}
      ></textarea>
      {@render problem(which, wrong)}
      {#if types && parseSample(now.text).ok}{@render found(types, verb)}{:else if !wrong}<p id="{uid}-{which}-help" class="muted small">{help}</p>{/if}
      {#if which === "answer" && request.method === "GET" && onTry && api}<button type="button" class="link-btn add-value" onclick={tryIt}><Icon name="play" size={12} /> {tr("Get one from a test server…")}</button>{/if}
    {/if}
  </fieldset>
{/snippet}

<div class="modal-backdrop" role="presentation" out:leave|global>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div class="modal connect" role="dialog" tabindex="-1" aria-modal="true" aria-labelledby="{uid}-title" use:dialogBox={{ onClose: cancel }} bind:this={dialog} onkeydown={onKeydown}>
    <header>
      <h3 id="{uid}-title">{title}</h3>
      {#if opened.kind === "server"}<span class="muted small">{tr("Step {1} of {2}", step === "server" ? 1 : 2, 2)}</span>{/if}
    </header>
    <form onsubmit={submit} novalidate>
      {#if step === "server"}
        {#if !settingsOf}
          <label>
            {tr("Name in this app")}
            <input bind:value={server.name} aria-invalid={bad(serverBad, "name") !== undefined} aria-describedby="{uid}-name" onblur={touch("name")} maxlength="40" spellcheck="false" />
          </label>
          {@render problem("name", bad(serverBad, "name"))}
        {/if}
        {#if server.address !== null}
          <label>
            {tr("Address")}
            <input bind:value={server.address} placeholder={tr("http://erp.local:8080")} aria-invalid={bad(serverBad, "address") !== undefined} aria-describedby="{uid}-address" onblur={touch("address")} spellcheck="false" />
          </label>
          {@render problem("address", bad(serverBad, "address"))}
          <label><input type="checkbox" bind:checked={server.perPc} /> {tr("Each PC can use its own address")}</label>
        {:else}
          <p class="muted">{tr("The address is worked out in code. Change it in the Code view.")}</p>
        {/if}
        {#if server.profile !== null}
          <label><input type="checkbox" bind:checked={signIn} /> {tr("The server asks for a key")}</label>
          {#if signIn}
            <label>
              {tr("Name of the sign-in")}
              <input bind:value={server.profile} placeholder="erp" aria-invalid={bad(serverBad, "profile") !== undefined} aria-describedby="{uid}-profile {uid}-profile-help" onblur={touch("profile")} spellcheck="false" />
            </label>
            {@render problem("profile", bad(serverBad, "profile"))}
            <p id="{uid}-profile-help" class="muted small">{tr("The key itself is set on each PC and never goes into the app. The Inspector shows what to write there.")}</p>
          {/if}
        {:else}
          <p class="muted">{tr("Sign-in is worked out in code. Change it in the Code view.")}</p>
        {/if}
        <fieldset>
          <legend>{tr("If the server is slow")}</legend>
          <div class="wait-row">
            {#if server.timeout !== null}
              <label>
                {tr("Seconds to wait for an answer")}
                <input inputmode="decimal" bind:value={server.timeout} aria-invalid={bad(serverBad, "timeout") !== undefined} aria-describedby="{uid}-timeout" onblur={touch("timeout")} />
              </label>
            {/if}
            {#if server.retries !== null}
              <label>
                {tr("Times to try again")}
                <input inputmode="numeric" bind:value={server.retries} aria-invalid={bad(serverBad, "retries") !== undefined} aria-describedby="{uid}-retries" onblur={touch("retries")} />
              </label>
            {/if}
          </div>
          {@render problem("timeout", bad(serverBad, "timeout"))}
          {@render problem("retries", bad(serverBad, "retries"))}
          {#if server.timeout === null || server.retries === null}<p class="muted small">{tr("Some of this is worked out in code. Change it in the Code view.")}</p>{/if}
          {#if wait !== null}
            <p class="longest-wait"><Words text={"An operator waits at most **{1}**."} values={[waitWords(wait)]} /></p>
            {#if Number(server.retries) > 0}<p class="muted small">{tr("Only requests that are safe to send twice are tried again, such as reading.")}</p>{/if}
          {/if}
        </fieldset>
      {:else}
        {#if onImport && !editing && api}
          <p class="muted small">{tr("Does the server have an OpenAPI file?")} <button type="button" class="link-btn" onclick={() => onImport(api.name)}>{tr("Pick requests from it…")}</button></p>
        {/if}
        {#if !editing && view.apis.length}
          <fieldset class="chips">
            <legend>{tr("Which server?")} <span class="muted">{tr("An app can use as many as it needs, all at the same time.")}</span></legend>
            {#each view.apis as a (a.name)}
              <label class:on={api?.name === a.name} title={addressWords(view, a)}><input type="radio" name="{uid}-server" checked={api?.name === a.name} onchange={() => pickServer(a.name)} /> {a.name}</label>
            {/each}
            <label class:on={!api}><input type="radio" name="{uid}-server" checked={!api} onchange={() => pickServer("")} /> {tr("A new server")}</label>
          </fieldset>
        {/if}
        <div class="address-row">
          <label>
            {tr("Method")}
            <select value={request.method} onchange={(e) => { request.method = e.currentTarget.value as Method; if (!chosen) request.leaveOut = request.method === "PATCH"; }}>
              {#each METHODS as m (m.id)}<option value={m.id}>{METHOD_WORDS[m.id]}</option>{/each}
            </select>
          </label>
          <label>
            {tr("Address")}
            <input
              class="mono"
              value={typed}
              placeholder={api ? "/orders" : "http://erp.local:8080/orders"}
              aria-invalid={bad(requestBad, "path") !== undefined}
              aria-describedby="{uid}-path {uid}-path-help"
              onblur={(e) => { if (typed.trim()) touched.path = true; if (!(e.relatedTarget instanceof HTMLButtonElement)) sortOut(); }}
              onpaste={() => setTimeout(sortOut)}
              onkeydown={(e) => { if (e.key === "Tab") sortOut(); }}
              oninput={(e) => (typed = e.currentTarget.value)}
              spellcheck="false"
              autocomplete="off"
            />
          </label>
        </div>
        {@render problem("path", bad(requestBad, "path"))}
        <p id="{uid}-path-help" class="muted small">
          {#if api && /^https?:/.test(front) && path.startsWith("/")}<Words text={"Asks `{1}{2}`."} values={[front, path]} />
          {:else if api}{tr("Type what comes after the server's address, or paste a whole address.")}
          {:else}{tr("Paste the address the way the server's makers wrote it down.")}{/if}
          {#if api}<button type="button" class="link-btn" onclick={() => changeServer(api.name)}>{tr("Change {1}'s address or sign-in…", api.name)}</button>{/if}
        </p>
        {#if part}
          <p class="suggestion"><span><Words text={"Is **{1}** different each time?"} values={[part.text]} /></span> <button type="button" class="btn small" onclick={makeChanging}>{tr("Yes, let the event fill it in")}</button></p>
        {/if}
        {#if making && address.server && !requestBad.path}
          <fieldset class="new-server" transition:fold>
            <legend>{tr("New server")}</legend>
            <label>
              {tr("Its name in this app")}
              <input value={newServerName} aria-invalid={requestBad.server !== undefined} aria-describedby="{uid}-server" oninput={(e) => { server.name = e.currentTarget.value; serverNamed = true; }} maxlength="40" spellcheck="false" />
            </label>
            {@render problem("server", requestBad.server)}
            <label><input type="checkbox" bind:checked={signIn} /> {tr("The server asks for a key or password")}</label>
            {#if signIn}<p class="muted small">{tr("Each PC has its own, so it never goes into the app. Pick {1} in the outline afterwards to see what to set on a PC.", newServerName)}</p>{/if}
          </fieldset>
        {/if}

        {@render values("query", tr("Values after ?"), "page")}
        {#if hasBody(request.method)}
          {@render content("body", tr("Example of what is sent"), tr("Optional. Studio makes a field to fill in for each value."), tr("Nothing"), plan?.body ?? null, tr("Sends"))}
        {/if}
        {@render content("answer", tr("Example answer"), tr("Optional. Paste one real answer to use its values in the app. Preview answers with it too, so replace private data first."), tr("Nothing, only that it worked"), plan?.answer ?? null, tr("Answers with"))}

        {#if sheet}
          <label>
            {tr("When it worked")}
            <select value={thens.some((t) => t.id === thenId) ? thenId : thens[0]!.id} onchange={(e) => (thenId = e.currentTarget.value)}>
              {#each thens as t (t.id)}<option value={t.id}>{t.label}</option>{/each}
            </select>
          </label>
          {#if kept}<p class="muted small">{#if kept.typeSrc.startsWith("List<")}<Words text={"Makes the value **{1}** (`local.{2}`). Show it with a Table in Layout."} values={[nameWords(kept.name), kept.name]} />{:else}<Words text={"Makes the value **{1}** (`local.{2}`). Show it with a Text in Layout."} values={[nameWords(kept.name), kept.name]} />{/if}</p>{/if}
        {/if}

        <button type="button" class="link-btn more-toggle" aria-expanded={more} onclick={() => (more = !more)}><Icon name={more ? "chevron-down" : "chevron-right"} size={13} /> {tr("More options")}</button>
        {#if more}
          <div class="more" transition:fold>
            <label>
              {tr("Name of the request")}
              <input value={full.name} aria-invalid={bad(requestBad, "name") !== undefined} aria-describedby="{uid}-name" onblur={touch("name")} oninput={(e) => { request.name = e.currentTarget.value; named = request.name !== ""; }} maxlength="40" spellcheck="false" />
            </label>
            {@render problem("name", bad(requestBad, "name"))}
            {#each pathNames(path) as p (p)}
              <label class="path-type">
                <span><Words text={"**{1}** is"} values={[nameWords(p)]} /></span>
                <select value={request.pathTypes[p] ?? "String"} onchange={(e) => (request.pathTypes[p] = e.currentTarget.value)}>
                  {#each VALUE_TYPES as t (t.src)}<option value={t.src}>{t.label}</option>{/each}
                  {#if request.pathTypes[p] && !VALUE_TYPES.some((t) => t.src === request.pathTypes[p])}<option value={request.pathTypes[p]}>{typeWords(request.pathTypes[p]!)}</option>{/if}
                </select>
              </label>
            {:else}
              <p class="muted small"><Words text={"Write a part of the address that changes in braces: `/items/{serial}`."} /></p>
            {/each}
            {@render addValue("query", tr("Add a value after ?"))}
            {@render values("headers", tr("Values in headers"), "If-Match")}
            {@render addValue("headers", tr("Add a header"))}
            {#if hasBody(request.method) && !apiLeavesOut && (request.body.kind === "type" || plan?.body)}
              <div class="with-help">
                <label><input type="checkbox" checked={request.leaveOut} onchange={(e) => { request.leaveOut = e.currentTarget.checked; chosen = true; }} /> {tr("Leave out empty fields")}</label>
                <HelpTip topic={tr("leaving out empty fields")} text={tr("A field without a value is not sent at all. Most servers then keep what they have. Without this, the app sends null, which many servers read as “clear it”.")} />
              </div>
            {/if}
            {#if textFields.length > 0 || request.okWhen}
              <div class="with-help">
                <label><input type="checkbox" checked={request.okWhen !== null} onchange={(e) => (request.okWhen = e.currentTarget.checked ? { field: textFields.at(-1)!, text: "" } : null)} /> {tr("The answer says in words whether it worked")}</label>
                <HelpTip topic={tr("answers in words")} text={tr("Some servers answer even when they refuse, and write the reason in a text of the answer. Name that text and what it says when all went well: any other words then count as a problem, and the operator can read them.")} />
              </div>
              {#if request.okWhen}
                <label>
                  {tr("Which text")}
                  <select value={request.okWhen.field} onchange={(e) => (request.okWhen!.field = e.currentTarget.value)}>
                    {#each new Set([...textFields, request.okWhen.field]) as f (f)}<option value={f}>{f}</option>{/each}
                  </select>
                </label>
                <label>
                  {tr("What it says when it worked (can stay empty)")}
                  <input bind:value={request.okWhen.text} spellcheck="false" />
                </label>
              {/if}
            {/if}
            {#if request.method === "POST" || request.method === "PATCH"}
              <div class="with-help">
                <label><input type="checkbox" bind:checked={request.twice} /> {tr("Safe to send twice")}</label>
                <HelpTip topic={tr("safe to send twice")} text={tr("Turn this on only if the server ignores a repeat of the same request. A failed try is then sent again.")} />
              </div>
            {/if}
            {#if wait !== null}<p class="longest-wait"><Words text={"An operator waits at most **{1}** for this."} values={[waitWords(wait)]} /></p>{/if}
          </div>
        {/if}
      {/if}
      {#if error}<p class="field-error" role="alert">{error}</p>{/if}
      <div class="actions">
        <button type="button" onclick={cancel}>{step === "server" && settingsOf && opened.kind !== "settings" ? tr("Back") : added ? tr("Later") : tr("Cancel")}</button>
        <button type="submit" class="primary" disabled={busy}>
          {step === "server" ? (settingsOf ? tr("Save") : tr("Next: a request")) : editing ? tr("Save") : sheet ? tr("Add to the event") : tr("Add request")}
        </button>
      </div>
    </form>
  </div>
</div>
