<script lang="ts">
  import { HTTP_STATUS_WORDS } from "@gembarq/runtime-core";
  import type { CallDetail } from "../preview/call-detail.js";

  /** What one call in Preview sent and got back (A-50). */
  interface Props {
    call: CallDetail;
    /** Shows the request or event in the editor. */
    onShow?: (() => void) | undefined;
  }

  let { call, onShow }: Props = $props();
  const NO_ANSWER = {
    timeout: "No answer in time",
    network: "No connection",
    denied: "Not allowed by this PC's settings",
    unreadable: "The answer could not be read",
  } as const;
  const words = $derived(typeof call.status === "number" ? (HTTP_STATUS_WORDS[call.status] ?? (call.status < 300 ? "it worked" : "the server said no")) : NO_ANSWER[call.status]);
</script>

<div class="call-details" {@attach (el) => el.scrollIntoView?.({ block: "nearest" })} role="group" aria-label="What {call.name} sent and got back">
  <div class="call-part">
    <h4>Sent</h4>
    <p><code>{call.method} {call.path}</code></p>
    {#if call.signIn !== null}<p class="muted">{call.signIn ? `With the sign-in “${call.signIn}” of the PC. Preview does not use it.` : "With a key the app gives."}</p>{/if}
    {#each call.headers as [name, value] (name)}<p class="muted">{name}: {value || "(empty)"}</p>{/each}
    {#if call.sent !== null}<pre>{call.sent}</pre>{:else}<p class="muted">Nothing besides the address.</p>{/if}
  </div>
  <div class="call-part">
    <h4>Came back</h4>
    <p>{#if typeof call.status === "number"}<code>{call.status}</code> {/if}{words}{call.tries > 1 ? ` · after ${call.tries} tries` : ""}</p>
    {#if call.sample}<p class="muted">Made up by Preview: no scenario has an answer for this call yet.</p>{/if}
    {#if call.answer !== null}<pre>{call.answer}</pre>{:else}<p class="muted">Nothing.</p>{/if}
  </div>
  <p class="call-note muted">Only shown here. It is not written to a log or a file.{#if onShow} <button class="link" onclick={onShow}>Show in the editor</button>{/if}</p>
</div>
