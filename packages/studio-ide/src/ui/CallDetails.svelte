<script lang="ts">
  import { statusWords, type CallDetail } from "../preview/call-detail.js";

  /** What one call in Preview sent and got back (A-50). */
  interface Props {
    call: CallDetail;
    /** Shows the request or event in the editor. */
    onShow?: (() => void) | undefined;
    /** Keeps a test server's answer as mock data (A-52). */
    onRecord?: (() => void) | undefined;
  }

  let { call, onShow, onRecord }: Props = $props();
  const NOT_SENT = {
    changes: "it can change data, and Live mode only sends reads",
    files: "it sends or answers with a file",
    server: "its connection has no test server",
  } as const;
</script>

<div class="call-details" {@attach (el) => el.scrollIntoView?.({ block: "nearest" })} role="group" aria-label="What {call.name} sent and got back">
  <div class="call-part">
    <h4>Sent</h4>
    <p><code>{call.method} {call.path}</code></p>
    {#if call.signIn && call.live}<p class="muted">Signed in the way you set for the test server.</p>
    {:else if call.signIn !== null}<p class="muted">{call.signIn ? `With the sign-in “${call.signIn}” of the PC. Preview does not use it.` : "With a key the app gives."}</p>{/if}
    {#each call.headers as [name, value] (name)}<p class="muted">{name}: {value || "(empty)"}</p>{/each}
    {#if call.sent !== null}<pre>{call.sent}</pre>{:else if !(call.signIn && call.live)}<p class="muted">Nothing besides the address.</p>{/if}
  </div>
  <div class="call-part">
    <h4>Came back</h4>
    <p>{#if typeof call.status === "number"}<code>{call.status}</code> {/if}{statusWords(call.status)}{call.tries > 1 ? ` · after ${call.tries} tries` : ""}</p>
    {#if call.live}<p class="muted">From the test server.</p>{/if}
    {#if call.notSent}<p class="muted">Answered by the simulator, because {NOT_SENT[call.notSent]}.</p>{/if}
    {#if call.sample}<p class="muted">Made up by Preview: no scenario has an answer for this call yet.</p>{/if}
    {#if call.answer !== null}<pre>{call.answer}</pre>{:else}<p class="muted">Nothing.</p>{/if}
  </div>
  <p class="call-note muted">Only shown here. It is not written to a log or a file.{#if onShow} <button class="link" onclick={onShow}>Show in the editor</button>{/if}{#if onRecord && call.recorded} <button class="link" onclick={onRecord}>Keep as mock answer…</button>{/if}</p>
</div>
