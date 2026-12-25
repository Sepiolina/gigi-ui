<script lang="ts">
  import { leave } from "./motion.js";
  import { dialog } from "./overlays.js";
  import { onMount, untrack } from "svelte";
  import type { ViewModel } from "@gembarq/ir-types/edit";
  import { packageNameFor, type AssetFile, type PublishResult, type SigningKey, type StudioHost } from "../host.js";
  import {
    appVersion,
    changesSince,
    compareVersions,
    endpointsOf,
    inventoryOf,
    lastPublish,
    nextPatch,
    publishChecks,
    undescribed,
    recordPublish,
    type TestCheck,
  } from "../model/publish-check.js";
  import { languageLabel, openTexts } from "../model/languages.js";
  import { assetRefs, missingAssets } from "../model/assets.js";
  import Icon from "./Icon.svelte";

  /**
   * Publish (RFC-001 §8.5, §11): build + pack + sign the current text, then write the package to
   * a folder or the LAN share PCs poll. Needs the desktop app (native signing keys).
   */
  interface Props {
    host: StudioHost;
    sourceName: string;
    /** Where the app is saved, or `""`. */
    sourcePath?: string;
    /** Files in its `assets` folder; `null` when they are not known (A-56). */
    assets?: readonly AssetFile[] | null;
    /** Current text (the dialog publishes exactly this, saved or not). */
    source: () => Promise<string>;
    /** `true` when the text has errors (Publish is refused). */
    hasErrors: boolean;
    onClose: () => void;
    /** The app as it is now, for the checklist (A-33). */
    view?: ViewModel | null;
    errorCount?: number;
    /** Text of the app's mocks file, or `null`. */
    mocks?: () => Promise<string | null>;
    /** Runs the app's tests; `null` when it has none (A-66). */
    tests?: () => Promise<TestCheck | null>;
    /** Sets the app version (the Bump button). */
    onBump?: (version: string) => Promise<void>;
    /** Opens the signing setup (A-34). */
    onSetupSigning?: () => void;
    /** A package was published. */
    onPublished?: () => void;
  }

  let { host, sourceName, sourcePath = "", assets = null, source, hasErrors, onClose, view = null, errorCount, mocks, tests, onBump, onSetupSigning, onPublished }: Props = $props();

  const supported = $derived(typeof host.publish === "function");
  // The dialog opens for one file; the name can be changed from there.
  let name = $state(untrack(() => packageNameFor(sourceName)));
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

  // --- Checklist (A-33) ---
  let mocksText = $state<string | null>(null);
  let tested = $state.raw<TestCheck | "running" | null | undefined>(untrack(() => (tests ? "running" : undefined)));
  /** Bumped after a publish is recorded, so the checklist reads the new record. */
  let records = $state(0);
  const last = $derived((void records, nameOk ? lastPublish(name) : null));
  const version = $derived(view ? appVersion(view) : "");
  const assetCheck = $derived.by(() => {
    const used = view ? assetRefs(view).length : 0;
    return view && used > 0 && assets ? { used, missing: missingAssets(view, assets), saved: sourcePath !== "" } : undefined;
  });
  const checks = $derived(
    view
      ? publishChecks({ errors: errorCount ?? (hasErrors ? 1 : 0), version, last, endpoints: endpointsOf(view), mocks: mocksText, tests: tested, undescribed: undescribed(view), languages: (view.languages ?? []).map((l) => ({ name: languageLabel(l.code), open: openTexts(view, l.code) })), assets: assetCheck })
      : [],
  );
  const changes = $derived(view && last ? changesSince(last.inventory, inventoryOf(view)) : []);
  const bumpTo = $derived(last && compareVersions(version, last.version) <= 0 ? nextPatch(last.version) : null);

  onMount(async () => {
    void tests?.().then(
      (t) => (tested = t),
      (e: unknown) => (tested = { total: 0, failed: [], error: e instanceof Error ? e.message : String(e) }),
    );
    try {
      mocksText = (await mocks?.()) ?? null;
    } catch {
      mocksText = null;
    }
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
        sourcePath,
        name,
        target: { kind: targetKind, dir: dir.trim() },
        sequence: autoSequence ? null : Math.max(0, Math.floor(sequence)),
        key: key === "" ? null : key,
        includeSource,
      });
      if (result.ok) onPublished?.();
      if (result.ok && view) {
        recordPublish({ name, version: result.version, sequence: result.sequence, at: Date.now(), inventory: inventoryOf(view) });
        records++;
      }
    } catch (e) {
      result = { ok: false, message: e instanceof Error ? e.message : String(e) };
    } finally {
      busy = false;
    }
  }
</script>

<div class="modal-backdrop" role="presentation" out:leave|global onclick={(e) => e.target === e.currentTarget && onClose()}>
  <div class="modal publish-dialog" role="dialog" tabindex="-1" aria-modal="true" aria-labelledby="publish-title" use:dialog={{ onClose: onClose }}>
    <h3 id="publish-title">Publish {sourceName}</h3>
    {#if !supported}
      <p>Publishing signs the package with your dev key, so it needs the desktop app. In browser dev mode, use <code>gembarq-c pack</code>.</p>
    {:else}
      {#if checks.length > 0}
        <section class="publish-checks" aria-label="Before you publish">
          <ul class="checklist">
            {#each checks as c (c.id)}
              <li class="check {c.state}">
                <span class="check-icon" aria-hidden="true"><Icon name={c.state === "ok" ? "check" : c.state === "warn" ? "warning" : c.state === "wait" ? "clock" : "error"} size={14} /></span>
                <span class="check-text">
                  <b>{c.label}</b>{#if c.detail}<small>{c.detail}</small>{/if}
                </span>
                {#if c.id === "version" && bumpTo && onBump}
                  <button class="btn small" onclick={() => onBump(bumpTo)}>Bump to {bumpTo}</button>
                {/if}
              </li>
            {/each}
          </ul>
          {#if last}
            <details class="changes" open={changes.length > 0 && changes.length <= 3}>
              <summary>
                {#if changes.length === 0}No stations, widgets, events, fields or endpoints added or removed{:else}What changed since {last.version} ({new Date(last.at).toLocaleDateString()}){/if}
              </summary>
              {#each changes as g (g.kind)}
                <p class="change-group"><b>{g.title}</b>
                  {#each g.added as a, i (`+${i}${a}`)}<span class="chg add">+ {a}</span>{/each}
                  {#each g.removed as r, i (`-${i}${r}`)}<span class="chg del">− {r}</span>{/each}
                </p>
              {/each}
            </details>
          {:else}
            <p class="hint">First publish of <b>{name}</b> from this computer: the next one lists what changed.</p>
          {/if}
        </section>
      {:else if hasErrors}<p class="preview-problem" role="alert">Fix the errors in Problems first.</p>{/if}
      <label>Package name
        <input bind:value={name} aria-invalid={!nameOk} />
      </label>
      {#if !nameOk}<p class="hint">Lower-case letters, digits, <code>.</code>, <code>_</code> and <code>-</code>.</p>{/if}
      <fieldset>
        <legend>Target</legend>
        <label><input type="radio" name="target" value="lan" bind:group={targetKind} /> LAN share (PCs poll it)</label>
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
          <option value="">Unsigned (dev PCs only)</option>
        </select>
      </label>
      {#if keys.length === 0}
        <p class="hint sign-hint">No signing key yet, so PCs that check signatures will refuse this package.
          {#if onSetupSigning}<button class="link-btn" onclick={onSetupSigning}>Set up signing…</button>{:else}Create one with <code>gembarq-c keygen</code>.{/if}</p>
      {:else if key === ""}
        <p class="hint sign-hint">Unsigned packages run only on PCs set to <code>dev_unsigned</code>, never in production.
          {#if onSetupSigning}<button class="link-btn" onclick={onSetupSigning}>How PCs trust a key</button>{/if}</p>
      {:else if onSetupSigning}
        <p class="hint sign-hint">PCs need this key in their trusted_keys.toml. <button class="link-btn" onclick={onSetupSigning}>Set up PCs…</button></p>
      {/if}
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
