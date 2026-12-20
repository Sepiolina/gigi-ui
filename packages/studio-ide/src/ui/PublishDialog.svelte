<script lang="ts">
  import { onMount } from "svelte";
  import { packageNameFor, type PublishResult, type SigningKey, type StudioHost } from "../host.js";

  /**
   * Publish (RFC-001 §8.5, §11): build + pack + sign the current text, then write the package to
   * a folder or the LAN share stations poll. Needs the desktop app (native signing keys).
   */
  interface Props {
    host: StudioHost;
    sourceName: string;
    /** Current text (the dialog publishes exactly this, saved or not). */
    source: () => Promise<string>;
    /** `true` when the text has errors (Publish is refused). */
    hasErrors: boolean;
    onClose: () => void;
  }

  let { host, sourceName, source, hasErrors, onClose }: Props = $props();

  const supported = typeof host.publish === "function";
  let name = $state(packageNameFor(sourceName));
  let targetKind = $state<"lan" | "folder">("lan");
  let dir = $state("");
  let autoSequence = $state(true);
  let sequence = $state(1);
  let keys = $state.raw<SigningKey[]>([]);
  let key = $state<string>("");
  let includeSource = $state(true);
  let busy = $state(false);
  let result = $state.raw<PublishResult | null>(null);

  const nameOk = $derived(/^[a-z0-9][a-z0-9._-]{0,127}$/.test(name));
  const canPublish = $derived(supported && !hasErrors && nameOk && dir.trim() !== "" && !busy);

  onMount(async () => {
    if (!host.signingKeys) return;
    try {
      keys = await host.signingKeys();
      key = keys[0]?.name ?? "";
    } catch {
      keys = [];
    }
  });

  async function browse(): Promise<void> {
    const d = await host.pickFolder?.();
    if (d) dir = d;
  }

  async function publish(): Promise<void> {
    if (!host.publish) return;
    busy = true;
    result = null;
    try {
      result = await host.publish({
        source: await source(),
        sourceName,
        name,
        target: { kind: targetKind, dir: dir.trim() },
        sequence: autoSequence ? null : Math.max(0, Math.floor(sequence)),
        key: key === "" ? null : key,
        includeSource,
      });
    } catch (e) {
      result = { ok: false, message: e instanceof Error ? e.message : String(e) };
    } finally {
      busy = false;
    }
  }
</script>

<div class="modal-backdrop" role="presentation" onclick={(e) => e.target === e.currentTarget && onClose()}>
  <div class="modal publish-dialog" role="dialog" aria-modal="true" aria-labelledby="publish-title">
    <h3 id="publish-title">Publish {sourceName}</h3>
    {#if !supported}
      <p>Publishing signs the package with your dev key, so it needs the desktop app. In browser dev mode, use <code>gembarq-c pack</code>.</p>
    {:else}
      {#if hasErrors}<p class="preview-problem" role="alert">Fix the errors in Problems first.</p>{/if}
      <label>Package name
        <input bind:value={name} aria-invalid={!nameOk} />
      </label>
      {#if !nameOk}<p class="hint">Lower-case letters, digits, <code>.</code>, <code>_</code> and <code>-</code>.</p>{/if}
      <fieldset>
        <legend>Target</legend>
        <label><input type="radio" name="target" value="lan" bind:group={targetKind} /> LAN share (stations poll it)</label>
        <label><input type="radio" name="target" value="folder" bind:group={targetKind} /> Folder</label>
        <div class="row">
          <input class="grow" aria-label="Target folder" placeholder={targetKind === "lan" ? "\\\\server\\gembarq\\line7" : "C:\\packages"} bind:value={dir} />
          {#if host.pickFolder}<button onclick={browse}>Browse…</button>{/if}
        </div>
      </fieldset>
      <label><input type="checkbox" bind:checked={autoSequence} /> Next sequence number automatically</label>
      {#if !autoSequence}
        <label>Sequence <input type="number" min="0" bind:value={sequence} /></label>
      {/if}
      <label>Sign with
        <select bind:value={key} aria-label="Signing key">
          {#each keys as k (k.name)}<option value={k.name}>{k.name} ({k.keyId})</option>{/each}
          <option value="">Unsigned (dev stations only)</option>
        </select>
      </label>
      {#if keys.length === 0}<p class="hint">No dev keys found. Create one with <code>gembarq-c keygen</code>.</p>{/if}
      <label><input type="checkbox" bind:checked={includeSource} /> Include the source in the package</label>
      {#if result}
        {#if result.ok}
          <div class="publish-result ok" role="status">
            <p>Published <b>{name}</b> {result.version}, sequence {result.sequence}{result.keyId ? `, signed by ${result.keyId}` : ", unsigned"}.</p>
            <p class="mono">{result.path}</p>
            <p class="mono hint">{result.digest}</p>
            {#if result.warnings > 0}<p class="hint">{result.warnings} warning{result.warnings === 1 ? "" : "s"} (see Problems).</p>{/if}
          </div>
        {:else}
          <p class="preview-problem" role="alert">{result.message}</p>
        {/if}
      {/if}
    {/if}
    <div class="actions">
      <button onclick={onClose}>Close</button>
      {#if supported}<button class="primary" disabled={!canPublish} onclick={publish}>{busy ? "Publishing…" : "Publish"}</button>{/if}
    </div>
  </div>
</div>
