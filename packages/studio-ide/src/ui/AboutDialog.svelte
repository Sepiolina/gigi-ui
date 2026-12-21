<script lang="ts">
  import { onMount } from "svelte";
  import type { StudioHost } from "../host.js";

  /** About Gembarq Studio (A-34): version, where things live, and where to read more. */
  interface Props {
    host: StudioHost;
    version?: string;
    onClose: () => void;
  }

  let { host, version, onClose }: Props = $props();
  const uid = $props.id();
  let closeBtn = $state<HTMLButtonElement | undefined>(undefined);
  let keyFolder = $state<string | null>(null);

  onMount(async () => {
    closeBtn?.focus();
    keyFolder = (await host.keyFolder?.().catch(() => null)) ?? null;
  });

  const mode = host.kind === "tauri" ? "Desktop app" : host.kind === "browser" ? "Browser dev mode" : "In memory (tests)";

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  }
</script>

<div class="modal-backdrop" role="presentation" onclick={(e) => e.target === e.currentTarget && onClose()}>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div class="modal about" role="dialog" tabindex="-1" aria-modal="true" aria-labelledby="{uid}-title" onkeydown={onKeydown}>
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
    <div class="actions">
      <button class="primary" bind:this={closeBtn} onclick={onClose}>Close</button>
    </div>
  </div>
</div>
