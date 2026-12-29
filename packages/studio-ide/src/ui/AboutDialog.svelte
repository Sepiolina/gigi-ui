<script lang="ts">
  import { tr } from "../i18n/index.js";
  import Words from "./Words.svelte";
  import Modal from "./Modal.svelte";
  import { onMount } from "svelte";
  import type { StudioHost } from "../host.js";

  /** About Gembarq Studio (A-34): version, where things live, and where to read more. */
  interface Props {
    host: StudioHost;
    version?: string | undefined;
    /** Whether the AI helper is offered (A-51); off unless the author turned it on. */
    helperOn?: boolean | undefined;
    onHelperOn?: ((on: boolean) => void) | undefined;
    /** Updates of Studio (A-77); absent where it cannot update itself. */
    onUpdates?: (() => void) | undefined;
    onClose: () => void;
  }

  let { host, version, helperOn = false, onHelperOn, onUpdates, onClose }: Props = $props();
  let closeBtn = $state<HTMLButtonElement | undefined>(undefined);
  let keyFolder = $state<string | null>(null);

  onMount(async () => {
    closeBtn?.focus();
    keyFolder = (await host.keyFolder?.().catch(() => null)) ?? null;
  });

  const mode = $derived(host.kind === "tauri" ? tr("Desktop app") : host.kind === "browser" ? tr("Browser dev mode") : tr("In memory (tests)"));
</script>

<Modal title={tr("Gembarq Studio")} kind="about" {onClose}>
  {#snippet header(titleId)}
    <div class="about-head">
      <span class="brand-mark large" aria-hidden="true">G</span>
      <div>
        <h3 id={titleId}>{tr("Gembarq Studio")}</h3>
        <p class="muted">{tr("Design station screens, events and mock data")}{version ? ` · ${tr("version {1}", version)}` : ""}</p>
      </div>
    </div>
  {/snippet}
  <dl class="about-facts">
    <dt>{tr("Running as")}</dt><dd>{mode}</dd>
    <dt>{tr("Signing keys")}</dt><dd>{#if keyFolder}<code>{keyFolder}</code>{:else}{tr("Managed by the desktop app")}{/if}</dd>
    <dt>{tr("Instancer settings")}</dt><dd><Words text="`%ProgramData%\Gembarq\instancer.toml` or `/etc/gembarq/instancer.toml`" /></dd>
    <dt>{tr("Language and design")}</dt><dd><Words text="`docs/rfc/RFC-001-GEMBARQ.md` in the Gembarq repository" /></dd>
    <dt>{tr("Command line")}</dt><dd><code>gembarq-c check</code>, <code>build</code>, <code>pack</code>, <code>verify</code>, <code>keygen</code></dd>
  </dl>
  {#if onHelperOn && typeof host.chat === "function"}
    <label class="about-option">
      <input type="checkbox" checked={helperOn} onchange={(e) => onHelperOn(e.currentTarget.checked)} />
      <span>{tr("AI helper (optional)")}<small class="muted">{tr("Adds “Ask the helper…” to events and problems. It needs a language model that you run on this computer.")}</small></span>
    </label>
  {/if}
  <div class="actions">
    {#if onUpdates}<button type="button" onclick={onUpdates}>{tr("Look for updates…")}</button>{/if}
    <button type="button" class="primary" bind:this={closeBtn} onclick={onClose}>{tr("Close")}</button>
  </div>
</Modal>
