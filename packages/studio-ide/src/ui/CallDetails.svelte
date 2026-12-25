<script lang="ts">
  import { tr } from "../i18n/index.js";
  import { statusWords, type CallDetail } from "../preview/call-detail.js";

  /** What one call in Preview sent and got back (A-50). */
  interface Props {
    call: CallDetail;
    /** Shows the request or event in the editor. */
    onShow?: (() => void) | undefined;
    /** Keeps a test server's answer as mock data (A-52). */
    onRecord?: (() => void) | undefined;
    /** Opens the case of the made-up server that answered (A-72). */
    onCase?: (() => void) | undefined;
  }

  let { call, onShow, onRecord, onCase }: Props = $props();
  const NOT_SENT = $derived({
    changes: tr("it can change data, and Live mode only sends reads"),
    files: tr("it sends or answers with a file"),
    server: tr("its connection has no test server"),
  } as const);
</script>

<div class="call-details" {@attach (el) => el.scrollIntoView?.({ block: "nearest" })} role="group" aria-label={tr("What {1} sent and got back", call.name)}>
  <div class="call-part">
    <h4>{tr("Sent")}</h4>
    <p><code>{call.method} {call.path}</code></p>
    {#if call.signIn && call.live}<p class="muted">{tr("Signed in the way you set for the test server.")}</p>
    {:else if call.signIn !== null}<p class="muted">{call.signIn ? tr("With the sign-in “{1}” of the PC. Preview does not use it.", call.signIn) : tr("With a key the app gives.")}</p>{/if}
    {#each call.headers as [name, value] (name)}<p class="muted">{name}: {value || tr("(empty)")}</p>{/each}
    {#if call.sent !== null}<pre>{call.sent}</pre>{:else if !(call.signIn && call.live)}<p class="muted">{tr("Nothing besides the address.")}</p>{/if}
  </div>
  <div class="call-part">
    <h4>{tr("Came back")}</h4>
    <p>{#if call.noCase}{tr("No answer")}{:else}{#if typeof call.status === "number"}<code>{call.status}</code> {/if}{statusWords(call.status)}{/if}{call.tries > 1 ? tr(" · after {1} tries", call.tries) : ""}</p>
    {#if call.live}<p class="muted">{tr("From the test server.")}</p>{/if}
    {#if call.notSent}<p class="muted">{tr("Answered by the simulator, because {1}.", NOT_SENT[call.notSent])}</p>{/if}
    {#if call.sample}<p class="muted">{tr("Made up by Preview: the scenario has no case for this request yet.")}</p>{/if}
    {#if call.noCase}<p class="muted">{tr("The request has cases, but none of them fits this call, so the app got no answer.")}</p>{/if}
    {#if onCase && !call.live}<p><button class="link" onclick={onCase}>{call.noCase ? tr("Show its cases") : tr("Change this answer")}</button></p>{/if}
    {#if call.noCase}{:else if call.answer !== null}<pre>{call.answer}</pre>{:else}<p class="muted">{tr("Nothing.")}</p>{/if}
  </div>
  <p class="call-note muted">{tr("Only shown here. It is not written to a log or a file.")}{#if onShow} <button class="link" onclick={onShow}>{tr("Show in the editor")}</button>{/if}{#if onRecord && call.recorded} <button class="link" onclick={onRecord}>{tr("Keep as mock answer…")}</button>{/if}</p>
</div>
