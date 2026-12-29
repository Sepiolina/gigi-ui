<script lang="ts">
  import { errorText, tr } from "../i18n/index.js";
  import { onMount, untrack } from "svelte";
  import type { IrApp } from "@gembarq/ir-types";
  import type { ApiView, EndpointView } from "@gembarq/ir-types/edit";
  import type { StudioHost, TestServer } from "../host.js";
  import { nameWords } from "../model/catalog.js";
  import { typeWords } from "../model/complete.js";
  import { answerMisfit, startValues, testSpec, testValues, valueProblems } from "../model/test-request.js";
  import { callDetail, type CallDetail } from "../preview/call-detail.js";
  import { shapeOf } from "../model/data-form.js";
  import { parseSample } from "../model/sample-types.js";
  import type { RowType } from "../model/server-data.js";
  import CallDetails from "./CallDetails.svelte";
  import DataForm from "./DataForm.svelte";
  import Modal from "./Modal.svelte";
  import TestServerForm from "./TestServerForm.svelte";

  /** Sends one request of the app to its test server and shows the answer (A-52). */
  interface Props {
    host: StudioHost;
    filePath: string;
    api: ApiView;
    /** Missing: only set the test server. */
    endpoint?: EndpointView | undefined;
    appAddress: string;
    /** The app's IR, or `null` while it does not compile. */
    ir: () => Promise<IrApp | null>;
    /** Keeps an answer as mock data. */
    onRecord?: ((call: CallDetail) => void) | undefined;
    /** Takes a real answer as the example that describes the request. */
    onUseAnswer?: ((answer: string) => void) | undefined;
    onClose: () => void;
  }

  let { host, filePath, api, endpoint, appAddress, ir, onRecord, onUseAnswer, onClose }: Props = $props();
  const uid = $props.id();
  let server = $state.raw<TestServer | null | undefined>(undefined);
  let editing = $state(untrack(() => endpoint === undefined));
  const values = $derived(endpoint ? testValues(endpoint) : []);
  let typed = $state<Record<string, string>>({});
  let app = $state.raw<IrApp | null>(null);
  let tried = $state(false);
  let running = $state.raw<AbortController | null>(null);
  let call = $state.raw<CallDetail | null>(null);
  let misfit = $state<string | null>(null);
  let error = $state<string | null>(null);

  /** The server form shows: to change it, or because there is none yet. */
  const asking = $derived(editing || server === null);
  const bad = $derived(typeof values === "string" ? {} : valueProblems(values, typed));
  const changes = $derived(endpoint !== undefined && endpoint.method !== "GET");
  const ownHeaders = $derived(api.settings.some((s) => s.name === "headers"));

  let asText = $state(false);

  /** The JSON of a value as data for a form, or `null` when only its text will do. */
  function bodyForm(name: string): { readonly value: unknown; readonly type: RowType } | null {
    const a = app?.apis.find((x) => x.name === api.name);
    const ty = a?.endpoints.find((e) => e.name === endpoint?.name)?.params.find((p) => p.name === name)?.ty;
    const read = parseSample(typed[name] ?? "");
    if (!app || !a || !ty || !read.ok) return null;
    const type = { ty, jsonCase: a.json_case };
    return shapeOf(read.value, app, type) === "text" ? null : { value: read.value, type };
  }

  onMount(() => {
    void (async () => {
      try {
        server = (await host.testServers!(filePath)).find((s) => s.api === api.name) ?? null;
      } catch (e) {
        error = errorText(e);
        server = null;
      }
      app = await ir();
      if (endpoint && typeof values !== "string") {
        const start = startValues(values, app, api.name, endpoint.name);
        for (const [k, v] of Object.entries(start)) typed[k] ||= v;
      }
    })();
    return () => running?.abort();
  });

  async function send(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    tried = true;
    if (!endpoint || typeof values === "string" || running || Object.keys(bad).length) return;
    const ctl = new AbortController();
    running = ctl;
    call = null;
    misfit = null;
    error = null;
    const spec = testSpec(api, endpoint, values, $state.snapshot(typed));
    try {
      const res = await host.liveRequest!(filePath, spec, true, ctl.signal);
      if (ctl.signal.aborted) return;
      call = callDetail(0, spec, res, 1, false, { live: true });
      misfit = answerMisfit(res, app, api.name, endpoint.name);
    } catch (e) {
      error = errorText(e);
    } finally {
      if (running === ctl) running = null;
    }
  }

  function stop(): void {
    running?.abort();
    running = null;
  }
</script>

<Modal title={endpoint && !asking ? tr("Try “{1}”", nameWords(endpoint.name)) : tr("Test server for {1}", api.name)} kind="connect live-dialog" {onClose}>
  {#if server === undefined}
    <p class="muted">{tr("Loading…")}</p>
  {:else if asking}
    {#if error}<p class="field-error" role="alert">{error}</p>{/if}
    <TestServerForm
      {host}
      {filePath}
      api={api.name}
      {appAddress}
      now={server}
      onSaved={(s) => {
        server = s;
        if (endpoint) editing = false;
        else onClose();
      }}
      onRemoved={() => {
        server = null;
        onClose();
      }}
      onCancel={() => (endpoint && server ? (editing = false) : onClose())}
    />
  {:else if endpoint && server}
    <p class="live-target"><span class="live-pill">{tr("TEST SERVER")}</span> <code>{server.address}</code> <button type="button" class="link-btn" onclick={() => (editing = true)}>{tr("Change…")}</button></p>
    {#if typeof values === "string"}
      <p>{values}</p>
      <div class="actions"><button type="button" class="primary" onclick={onClose}>{tr("Close")}</button></div>
    {:else}
      <form onsubmit={send} novalidate>
        {#each values as v (v.name)}
          {#if v.place === "body"}
            {@const form = bodyForm(v.name)}
            <div class="case-body-head">
              <span>{tr("What to send")}</span>
              {#if form}<button type="button" class="link" onclick={() => (asText = !asText)}>{asText ? tr("Show as a form") : tr("Show as text")}</button>{/if}
            </div>
            {#if form && !asText}
              <DataForm label={tr("What to send")} value={form.value} ir={app} type={form.type} onValue={(x) => (typed[v.name] = JSON.stringify(x, null, 2))} />
            {:else}
              <textarea class="mono sample" rows="5" spellcheck="false" aria-label={tr("What to send")} bind:value={typed[v.name]} aria-invalid={tried && bad[v.name] !== undefined} aria-describedby="{uid}-{v.name}"></textarea>
            {/if}
          {:else}
            <label>
              {`${nameWords(v.name)} (${typeWords(v.typeSrc)})`}
              <input bind:value={typed[v.name]} placeholder={v.list ? tr("Several, with commas between them") : ""} aria-invalid={tried && bad[v.name] !== undefined} aria-describedby="{uid}-{v.name}" spellcheck="false" />
            </label>
          {/if}
          {#if tried && bad[v.name]}<p id="{uid}-{v.name}" class="field-error" role="alert">{bad[v.name]}</p>{/if}
        {/each}
        {#if ownHeaders}<p class="muted small">{tr("Headers this connection works out in code are not sent here. Live mode in Preview sends them.")}</p>{/if}
        {#if changes}<p class="live-warning">{tr("This request can change data on the test server.")}</p>{/if}
        {#if error}<p class="field-error" role="alert">{error}</p>{/if}
        {#if call}
          <CallDetails {call} />
          {#if misfit}<p class="live-warning" role="alert">{tr("The app could not read this answer: {1}", misfit)}</p>{/if}
        {/if}
        <div class="actions">
          {#if onUseAnswer && call?.recorded && typeof call.status === "number" && call.status < 300 && (misfit || endpoint.responseSrc === "Json")}
            <button type="button" class="push-left" onclick={() => onUseAnswer(JSON.stringify(call!.recorded!.rule.body, null, 2))}>{tr("Use this as the example")}</button>
          {:else if call?.recorded && onRecord}
            <button type="button" class="push-left" onclick={() => onRecord(call!)}>{tr("Keep as mock answer…")}</button>
          {/if}
          <button type="button" onclick={onClose}>{tr("Close")}</button>
          {#if running}<button type="button" class="primary" onclick={stop}>{tr("Stop waiting")}</button>
          {:else}<button type="submit" class="primary">{call ? tr("Send again") : tr("Send")}</button>{/if}
        </div>
      </form>
    {/if}
  {/if}
</Modal>
