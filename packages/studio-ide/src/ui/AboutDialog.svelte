<script lang="ts">
  import { leave } from "./motion.js";
  import { dialog } from "./overlays.js";
  import { onMount } from "svelte";
  import type { StudioHost } from "../host.js";

  /** About Gembarq Studio (A-34): version, where things live, and where to read more. */
  interface Props {
    host: StudioHost;
    version?: string | undefined;
    /** Whether the AI helper is offered (A-51); off unless the author turned it on. */
    helperOn?: boolean | undefined;
    onHelperOn?: ((on: boolean) => void) | undefined;
    onClose: () => void;
  }

  let { host, version, helperOn = false, onHelperOn, onClose }: Props = $props();
  const uid = $props.id();
  let closeBtn = $state<HTMLButtonElement | undefined>(undefined);
  let keyFolder = $state<string | null>(null);

  onMount(async () => {
    closeBtn?.focus();
    keyFolder = (await host.keyFolder?.().catch(() => null)) ?? null;
  });

  const mode = $derived(host.kind === "tauri" ? "Desktop app" : host.kind === "browser" ? "Browser dev mode" : "In memory (tests)");

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  }
</script>

<div class="modal-backdrop" role="presentation" out:leave|global onclick={(e) => e.target === e.currentTarget && onClose()}>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div class="modal about" role="dialog" tabindex="-1" aria-modal="true" aria-labelledby="{uid}-title" use:dialog={{ onClose: onClose }} onkeydown={onKeydown}>
    <div class="about-head">
      <span class="brand-mark large" aria-hidden="true">G</span>
      <div>
        <h3 id="{uid}-title">Gembarq Studio</h3>
        <p class="muted">Design station screens, events and mock data{version ? ` · version ${version}` : ""}</p>
      </div>
    </div>
    <dl class="about-facts">
      <dt>Running as</dt><dd>{mode}</dd>
      <dt>Signing keys</dt><dd>{#if keyFolder}<code>{keyFolder}</code>{:else}Managed by the desktop app{/if}</dd>
      <dt>Instancer settings</dt><dd><code>%ProgramData%\Gembarq\instancer.toml</code> or <code>/etc/gembarq/instancer.toml</code></dd>
      <dt>Language and design</dt><dd><code>docs/rfc/RFC-001-GEMBARQ.md</code> in the Gembarq repository</dd>
      <dt>Command line</dt><dd><code>gembarq-c check</code>, <code>build</code>, <code>pack</code>, <code>verify</code>, <code>keygen</code></dd>
    </dl>
    {#if onHelperOn && typeof host.chat === "function"}
      <label class="about-option">
        <input type="checkbox" checked={helperOn} onchange={(e) => onHelperOn(e.currentTarget.checked)} />
        <span>AI helper (optional)<small class="muted">Adds “Ask the helper…” to events and problems. It needs a language model that you run on this computer.</small></span>
      </label>
    {/if}
    <div class="actions">
      <button class="primary" bind:this={closeBtn} onclick={onClose}>Close</button>
    </div>
  </div>
</div>
