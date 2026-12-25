<script lang="ts">
  import { errorText, tr } from "../i18n/index.js";
  import { onMount, untrack } from "svelte";
  import type { StudioHost, TestServer } from "../host.js";
  import type { LiveMode } from "../preview/session.js";
  import Modal from "./Modal.svelte";
  import TestServerForm from "./TestServerForm.svelte";

  /** Turns Live mode on (A-52): which connections have a test server, and whether changes are sent. */
  interface Props {
    host: StudioHost;
    filePath: string;
    /** The app's connections with the address each one uses. */
    apis: readonly { readonly name: string; readonly address: string }[];
    now: LiveMode | null;
    onStart: (mode: LiveMode) => void;
    onClose: () => void;
  }

  let { host, filePath, apis, now, onStart, onClose }: Props = $props();
  let servers = $state.raw<readonly TestServer[] | null>(null);
  let editing = $state<string | null>(null);
  let changes = $state(untrack(() => now?.changes ?? false));
  let error = $state<string | null>(null);
  const ready = $derived(apis.filter((a) => servers?.some((s) => s.api === a.name)).map((a) => a.name));

  async function load(): Promise<void> {
    try {
      servers = await host.testServers!(filePath);
    } catch (e) {
      servers = [];
      error = errorText(e);
    }
  }
  onMount(() => void load());

  async function back(): Promise<void> {
    editing = null;
    await load();
  }
</script>

<Modal title={editing ? tr("Test server for {1}", editing) : tr("Live mode")} kind="live-dialog" {onClose}>
  {#if editing}
    <TestServerForm {host} {filePath} api={editing} appAddress={apis.find((a) => a.name === editing)?.address ?? ""} now={servers?.find((s) => s.api === editing) ?? null} onSaved={() => void back()} onRemoved={() => void back()} onCancel={() => (editing = null)} />
  {:else}
    <p>{tr("Preview asks your test servers instead of the simulator. It turns off when you close the app or Studio.")}</p>
    {#if servers === null}
      <p class="muted">{tr("Loading…")}</p>
    {:else}
      <ul class="live-list">
        {#each apis as a (a.name)}
          {@const s = servers.find((x) => x.api === a.name)}
          <li>
            <span><b>{a.name}</b><span class="muted small">{s ? tr("Asks {1}", s.address) : tr("Stays simulated")}</span></span>
            <button type="button" class="btn small" aria-label={s ? tr("Change the test server for {1}", a.name) : tr("Set the test server for {1}", a.name)} onclick={() => (editing = a.name)}>{s ? tr("Change…") : tr("Set test server…")}</button>
          </li>
        {:else}
          <li class="muted">{tr("This app has no server connections.")}</li>
        {/each}
      </ul>
    {/if}
    <label><input type="checkbox" bind:checked={changes} /> {tr("Also send requests that change data")}</label>
    <p class="muted small">{changes ? tr("Pressing a button in the app can change data on the test server.") : tr("Only reads are sent. Sending, changing and deleting stay simulated.")} {tr("Files and streams are always simulated.")}</p>
    {#if error}<p class="field-error" role="alert">{error}</p>{/if}
    <div class="actions">
      <button type="button" onclick={onClose}>{tr("Cancel")}</button>
      <button type="button" class="primary" disabled={ready.length === 0} onclick={() => onStart({ apis: ready, changes })}>{now ? tr("Apply") : tr("Go live")}</button>
    </div>
  {/if}
</Modal>
