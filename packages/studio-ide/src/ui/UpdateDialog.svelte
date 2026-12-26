<script lang="ts">
  import { onMount } from "svelte";
  import { dateLocale, tr } from "../i18n/index.js";
  import { sizeWords } from "../model/assets.js";
  import { failureText, newsOf } from "../model/updates.js";
  import Icon from "./Icon.svelte";
  import Modal from "./Modal.svelte";
  import { fold } from "./motion.js";
  import type { Updates } from "./updates.svelte.js";

  /** A newer Studio (A-77): what is new, fetch it, and start again with it. */
  interface Props {
    updates: Updates;
    /** The version that runs now. */
    version: string;
    /** Asks about unsaved changes and installs. */
    onInstall: () => void;
  }

  let { updates, version, onInstall }: Props = $props();

  const offer = $derived(updates.offer);
  const news = $derived(offer ? newsOf(offer.notes) : []);
  const step = $derived(updates.step);
  const share = $derived(offer?.size ? Math.min(100, Math.round((updates.bytes / offer.size) * 100)) : 0);
  const day = $derived(offer?.published ? new Date(offer.published).toLocaleDateString(dateLocale(), { day: "numeric", month: "long", year: "numeric" }) : "");
  let main = $state<HTMLButtonElement | undefined>(undefined);
  // The next step, not the check box above it.
  onMount(() => main?.focus());
  const close = (): void => updates.close();
</script>

<Modal title={offer ? tr("Gembarq Studio {1} is here", offer.version) : tr("Updates")} kind="update" onClose={close}>
  {#if offer}
    <p class="muted update-facts">{tr("You have {1}.", version)}{day ? ` ${tr("The new one came out on {1}.", day)}` : ""}</p>
    {#if news.length > 0}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex -->
      <div class="update-news" role="region" aria-label={tr("What is new")} tabindex="0">
        {#each news as line, i (i)}
          {#if line.kind === "heading"}<h4>{line.text}</h4>
          {:else if line.kind === "item"}<p class="update-item"><Icon name="check" size={14} /><span>{line.text}</span></p>
          {:else}<p>{line.text}</p>{/if}
        {/each}
      </div>
    {/if}
    {#if step === "fetching"}
      <div class="update-progress" transition:fold>
        <div class="update-bar" role="progressbar" aria-label={tr("Fetching the update")} aria-valuemin="0" aria-valuemax="100" aria-valuenow={share}><span style:width="{share}%"></span></div>
        <small class="muted">{tr("{1} of {2}. You can close this window and go on working.", sizeWords(updates.bytes), sizeWords(offer.size ?? 0))}</small>
      </div>
    {:else if step === "ready"}
      <p class="update-ready" role="status" transition:fold><Icon name="check" />{tr("Ready. Studio closes for a moment and opens again with your app.")}</p>
    {:else if step === "installing"}
      <p class="update-ready" role="status" transition:fold>{tr("Installing. Studio opens again by itself.")}</p>
    {:else if offer.size === null}
      <p class="hint">{tr("This Studio was not put here by an installer, so it cannot update itself. The new one is on its page on GitHub.")}</p>
    {/if}
  {:else if step === "looking"}
    <p class="muted" role="status">{tr("Looking for a newer Studio…")}</p>
  {:else if updates.looked && !updates.failure}
    <p class="update-ready" role="status"><Icon name="check" />{tr("You have the newest Gembarq Studio ({1}).", version)}</p>
  {/if}
  {#if updates.failure}
    <p class={updates.failure.kind === "stopped" ? "hint" : "error"} role="alert" transition:fold>{failureText(updates.failure)}</p>
  {/if}

  <label class="about-option">
    <input type="checkbox" checked={updates.prefs.auto} onchange={(e) => updates.set({ auto: e.currentTarget.checked })} />
    <span>{tr("Look for updates when Studio starts")}<small class="muted">{tr("Studio asks GitHub for the newest version. It sends nothing about you or your apps, and installs nothing until you say so.")}</small></span>
  </label>

  <div class="actions">
    {#if offer}
      {#if offer.size === null || updates.failure}<button onclick={() => void updates.openPage()}>{tr("Open its page on GitHub")}</button>{/if}
      <span class="spacer"></span>
      {#if step === "fetching"}
        <button onclick={() => updates.stop()}>{tr("Stop")}</button>
        <button onclick={close}>{tr("Close")}</button>
      {:else if step !== "installing"}
        <button onclick={close}>{tr("Later")}</button>
        {#if step === "ready"}<button class="primary" onclick={onInstall}>{tr("Restart and update")}</button>
        {:else if offer.size !== null}<button class="primary" bind:this={main} onclick={() => void updates.fetch()}>{updates.failure ? tr("Try again") : tr("Get the update ({1})", sizeWords(offer.size))}</button>{/if}
      {/if}
    {:else}
      <span class="spacer"></span>
      <button onclick={close}>{tr("Close")}</button>
      <button class="primary" disabled={step === "looking"} onclick={() => void updates.look()}>{tr("Look again")}</button>
    {/if}
  </div>
</Modal>
