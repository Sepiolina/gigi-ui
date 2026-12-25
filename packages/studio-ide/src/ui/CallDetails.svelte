<script lang="ts" module>
  /** Text of a call as data again, when a form can show it. */
  function dataOf(text: string | null): unknown {
    if (text === null || !/^\s*[[{]/.test(text)) return undefined;
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return undefined;
    }
  }
</script>

<script lang="ts">
  import { tr } from "../i18n/index.js";
  import { shapeOf } from "../model/data-form.js";
  import { statusWords, type CallDetail } from "../preview/call-detail.js";
  import DataForm from "./DataForm.svelte";
  import Icon from "./Icon.svelte";

  /** What one call in Preview sent and got back (A-50), as fields and tables (A-74). */
  interface Props {
    call: CallDetail;
    /** How long the answer takes, in ms. */
    ms?: number | undefined;
    /** Under each other, for a small panel. */
    narrow?: boolean;
    /** Shows the request or event in the editor. */
    onShow?: (() => void) | undefined;
    /** Keeps a test server's answer as mock data (A-52). */
    onRecord?: (() => void) | undefined;
    /** Opens the case of the made-up server that answered (A-72). */
    onCase?: (() => void) | undefined;
  }

  let { call, ms, narrow = false, onShow, onRecord, onCase }: Props = $props();
  const NOT_SENT = $derived({
    changes: tr("it can change data, and Live mode only sends reads"),
    files: tr("it sends or answers with a file"),
    server: tr("its connection has no test server"),
  } as const);
  const tone = $derived(call.noCase || typeof call.status !== "number" ? "none" : call.status >= 400 ? "no" : "ok");
  const sent = $derived(dataOf(call.sent));
  const answer = $derived(dataOf(call.answer));
  let asText = $state(false);
  let copied = $state<string | null>(null);

  async function copy(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      copied = tr("Copied");
    } catch {
      copied = tr("Copying is not possible here.");
    }
    setTimeout(() => (copied = null), 1500);
  }
</script>

{#snippet data(label: string, text: string, value: unknown)}
  {#if value !== undefined && !asText && shapeOf(value, null, null) !== "text"}
    <DataForm {label} {value} fixed />
  {:else}<pre>{text}</pre>{/if}
{/snippet}

<div class="call-details" class:narrow {@attach (el) => el.scrollIntoView?.({ block: "nearest" })} role="group" aria-label={tr("What {1} sent and got back", call.name)}>
  <div class="call-part">
    <h4><Icon name="arrow-up" size={13} />{tr("Sent")}</h4>
    <p><code>{call.method} {call.path}</code></p>
    {#if call.signIn && call.live}<p class="muted">{tr("Signed in the way you set for the test server.")}</p>
    {:else if call.signIn !== null}<p class="muted">{call.signIn ? tr("With the sign-in “{1}” of the PC. Preview does not use it.", call.signIn) : tr("With a key the app gives.")}</p>{/if}
    {#each call.headers as [name, value] (name)}<p class="muted">{name}: {value || tr("(empty)")}</p>{/each}
    {#if call.sent !== null}{@render data(tr("Sent"), call.sent, sent)}{:else if !(call.signIn && call.live)}<p class="muted">{tr("Nothing besides the address.")}</p>{/if}
  </div>
  <div class="call-part">
    <h4><Icon name="arrow-down" size={13} />{tr("Came back")}</h4>
    <p><span class="call-status {tone}">{#if call.noCase}{tr("No answer")}{:else}{statusWords(call.status)}{#if typeof call.status === "number"}<code>{call.status}</code>{/if}{/if}</span>{call.tries > 1 ? tr(" · after {1} tries", call.tries) : ""}{ms ? tr(" · takes {1} s", ms / 1000) : ""}</p>
    {#if call.live}<p class="muted">{tr("From the test server.")}</p>{/if}
    {#if call.switched}<p class="muted">{tr("You switched this request to answer so for now.")}</p>{/if}
    {#if call.notSent}<p class="muted">{tr("Answered by the simulator, because {1}.", NOT_SENT[call.notSent])}</p>{/if}
    {#if call.sample}<p class="muted">{tr("Made up by Preview: the scenario has no case for this request yet.")}</p>{/if}
    {#if call.noCase}<p class="muted">{tr("The request has cases, but none of them fits this call, so the app got no answer.")}</p>{/if}
    {#if onCase && !call.live}<p><button type="button" class="link" onclick={onCase}>{call.noCase ? tr("Show its cases") : call.switched ? tr("Show the switch") : tr("Change this answer")}</button></p>{/if}
    {#if call.noCase}{:else if call.answer !== null}{@render data(tr("Came back"), call.answer, answer)}{:else}<p class="muted">{tr("Nothing.")}</p>{/if}
  </div>
  <p class="call-note muted">
    {#if sent !== undefined || answer !== undefined}<button type="button" class="link" onclick={() => (asText = !asText)}>{asText ? tr("Show as a form") : tr("Show as text")}</button>{" "}{/if}
    {#if call.answer !== null}<button type="button" class="link" onclick={() => void copy(call.answer!)}>{copied ?? tr("Copy the answer")}</button>{" "}{/if}
    {#if onShow}<button type="button" class="link" onclick={onShow}>{tr("Show in the editor")}</button>{" "}{/if}
    {#if onRecord && call.recorded}<button type="button" class="link" onclick={onRecord}>{tr("Keep as mock answer…")}</button>{" "}{/if}
    <span class="call-private">{tr("Only shown here. It is not written to a log or a file.")}</span>
  </p>
</div>
