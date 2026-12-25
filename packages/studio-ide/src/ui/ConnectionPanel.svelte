<script lang="ts" module>
  /** What the Inspector asks Studio to open for a connection (A-52). */
  export type ConnectionTool =
    | { readonly kind: "server"; readonly api: string }
    | { readonly kind: "try"; readonly api: string; readonly endpoint: string }
    | { readonly kind: "import"; readonly api: string };
</script>

<script lang="ts">
  import { tr } from "../i18n/index.js";
  import Words from "./Words.svelte";
  import type { ApiView, EditCommand, EndpointView, ViewModel } from "@gembarq/ir-types/edit";
  import { nameWords } from "../model/catalog.js";
  import { typeWords } from "../model/complete.js";
  import { addressWords, pcSetup, requestForm, requestWords, serverForm, triesAgain, waitOf, waitWords } from "../model/connections.js";
  import type { ConnectTarget } from "./connect-target.js";
  import Icon from "./Icon.svelte";
  import Snippet from "./Snippet.svelte";

  /** The Inspector's page for a server connection, or for one of its requests (A-49). */
  interface Props {
    view: ViewModel;
    api: ApiView;
    endpoint?: EndpointView | undefined;
    readOnly: boolean;
    run: (cmd: EditCommand) => Promise<string | null>;
    /** Opens the connection forms. */
    onConnect?: ((t: ConnectTarget) => void) | undefined;
    onSelect?: ((path: string) => void) | undefined;
    /** Test servers and the OpenAPI import (A-52); test servers need the desktop app. */
    onTool?: ((t: ConnectionTool) => void) | undefined;
    canTest?: boolean;
  }

  let { view, api, endpoint, readOnly, run, onConnect, onSelect, onTool, canTest = false }: Props = $props();
  const form = $derived(serverForm(view, api));
  const wait = $derived(waitOf(api, endpoint));
  const setup = $derived(pcSetup(view, api));
  let error = $state<string | null>(null);

  async function remove(ep: EndpointView): Promise<void> {
    error = await run({ kind: "delete_node", node: ep.node });
  }
</script>

<div class="insp-head">
  <span class="insp-icon" aria-hidden="true"><Icon name="api" /></span>
  {#if endpoint}
    <div class="insp-title"><h3>{nameWords(endpoint.name)}</h3><p class="where">{tr("A request to {1}", api.name)}</p></div>
  {:else}
    <div class="insp-title"><h3>{api.name}</h3><p class="where">{tr("A server the app talks to")}</p></div>
  {/if}
</div>

<dl class="facts words">
  {#if endpoint}
    <dt>{tr("Does")}</dt><dd>{requestWords(endpoint)}</dd>
    {#if endpoint.params.length}<dt>{tr("Needs")}</dt><dd>{endpoint.params.map((p) => `${nameWords(p.name)} (${typeWords(p.typeSrc)})`).join(", ")}</dd>{/if}
    <dt>{tr("Answers with")}</dt><dd>{endpoint.responseSrc === "Unit" ? tr("nothing, only that it worked") : typeWords(endpoint.responseSrc)}</dd>
    <dt>{tr("If it fails")}</dt><dd>{triesAgain(endpoint) && form.retries !== "0" ? tr("tries again by itself") : tr("is not sent again")}</dd>
  {:else}
    <dt>{tr("Address")}</dt><dd>{addressWords(view, api)}</dd>
    <dt>{tr("Sign-in")}</dt><dd>{form.profile === null ? tr("set in code") : form.profile ? tr("key “{1}” on each PC", form.profile) : tr("none")}</dd>
    <dt>{tr("Waits")}</dt><dd>{form.timeout === null ? tr("set in code") : tr("{1} s per try", form.timeout)}{form.retries !== null && form.retries !== "0" ? `, ${tr("tries again up to {1} times", form.retries)}` : ""}</dd>
  {/if}
  {#if wait !== null && endpoint?.method !== "SSE"}<dt>{tr("Longest wait")}</dt><dd><b>{waitWords(wait)}</b></dd>{/if}
</dl>

{#if endpoint && onTool && canTest && endpoint.method !== "SSE"}
  <div class="add-buttons"><button class="btn small" onclick={() => onTool({ kind: "try", api: api.name, endpoint: endpoint.name })}><Icon name="play" size={12} /> {tr("Try it on a test server…")}</button></div>
{/if}
{#if onConnect}
  {#if endpoint}
    {#if requestForm(endpoint)}
      <div class="add-buttons">
        <button class="btn small" disabled={readOnly} onclick={() => onConnect({ kind: "request", api: api.name, endpoint: endpoint.name })}>{tr("Change request…")}</button>
        <button class="btn small" disabled={readOnly} onclick={() => void remove(endpoint)}>{tr("Delete request")}</button>
      </div>
    {:else}
      <p class="hint">{tr("This request uses something the form does not show. Change it in the Code view.")}</p>
    {/if}
  {:else}
    <div class="add-buttons"><button class="btn small" disabled={readOnly} onclick={() => onConnect({ kind: "settings", api: api.name })}>{tr("Change server…")}</button>{#if onTool && canTest}<button class="btn small" onclick={() => onTool({ kind: "server", api: api.name })}>{tr("Test server…")}</button>{/if}</div>
    <h4>{tr("Requests")}</h4>
    <ul class="request-list">
      {#each api.endpoints as ep (ep.node.path)}
        <li><button onclick={() => onSelect?.(ep.node.path)}><b>{nameWords(ep.name)}</b><span class="muted">{requestWords(ep)}</span></button></li>
      {:else}
        <li class="muted">{tr("None yet.")}</li>
      {/each}
    </ul>
    <div class="add-buttons"><button class="btn small" disabled={readOnly} onclick={() => onConnect({ kind: "request", api: api.name })}><Icon name="plus" size={12} /> {tr("Add a request")}</button>{#if onTool}<button class="btn small" disabled={readOnly} onclick={() => onTool({ kind: "import", api: api.name })}>{tr("From an OpenAPI file…")}</button>{/if}</div>
  {/if}
{/if}
{#if !endpoint && setup}
  <h4>{tr("On each PC")}</h4>
  <p class="hint"><Words text="Write this in `instancer.toml`." /> {#if form.profile}{tr("The key goes into the environment variable it names; the header is the one your server asks for.")}{/if}</p>
  <Snippet text={setup} />
{/if}
{#if error}<p class="error" role="alert">{error}</p>{/if}
