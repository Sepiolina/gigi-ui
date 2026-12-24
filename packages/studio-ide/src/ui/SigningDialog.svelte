<script lang="ts">
  import { leave } from "./motion.js";
  import { dialog as dialogBox } from "./overlays.js";
  import { onMount } from "svelte";
  import type { KeyTrust, SigningKey, StudioHost, TrustFileWrite } from "../host.js";
  import {
    SIGNING_TROUBLE,
    INSTANCER_CONFIG_DIRS,
    cliSigningSteps,
    keyNameProblem,
    instancerTrustToml,
    suggestKeyName,
  } from "../model/signing.js";
  import { copyText, NO_CLIPBOARD } from "./clipboard.js";
  import Icon from "./Icon.svelte";

  /**
   * Signing setup (A-34): three steps that take an author from no key to PCs that accept
   * their packages. 1) create or pick a key, 2) give PCs its public half, 3) publish signed
   * and check. Without a host that manages keys (browser dev mode) it shows the CLI commands.
   */
  interface Props {
    host: StudioHost;
    /** File name of the open app, for the CLI commands. */
    sourceName?: string | undefined;
    onClose: () => void;
    /** Opens Publish (only when an app is open). */
    onPublish?: (() => void) | undefined;
    /** Number of keys after a change. */
    onKeys?: ((count: number) => void) | undefined;
    /** A PC trust file was written. */
    onTrustSaved?: (() => void) | undefined;
  }

  let { host, sourceName = "app.gembarq", onClose, onPublish, onKeys, onTrustSaved }: Props = $props();
  const uid = $props.id();

  const managed = $derived(typeof host.createSigningKey === "function" && typeof host.keyTrust === "function");
  let step = $state(0);
  let keys = $state.raw<SigningKey[]>([]);
  let chosen = $state("");
  let folder = $state<string | null>(null);
  let newName = $state("");
  let creating = $state(false);
  let error = $state<string | null>(null);
  let trust = $state.raw<KeyTrust | null>(null);
  let wrote = $state.raw<TrustFileWrite | null>(null);
  let copied = $state<string | null>(null);
  let dialog = $state<HTMLDivElement | undefined>(undefined);

  const nameProblem = $derived(keyNameProblem(newName.trim(), keys.map((k) => k.name)));
  const instancerToml = $derived(trust ? instancerTrustToml([trust.keyId]) : "");

  onMount(async () => {
    dialog?.focus();
    await refresh();
    newName = suggestKeyName(keys.map((k) => k.name));
    folder = (await host.keyFolder?.().catch(() => null)) ?? null;
  });

  async function refresh(): Promise<void> {
    try {
      keys = (await host.signingKeys?.()) ?? [];
    } catch {
      keys = [];
    }
    if (!keys.some((k) => k.name === chosen)) chosen = keys[0]?.name ?? "";
    await loadTrust();
  }

  async function loadTrust(): Promise<void> {
    wrote = null;
    trust = null;
    if (!chosen || !host.keyTrust) return;
    try {
      trust = await host.keyTrust(chosen);
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }

  async function create(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    const name = newName.trim();
    if (nameProblem || !host.createSigningKey) return;
    creating = true;
    error = null;
    try {
      const made = await host.createSigningKey(name);
      chosen = made.name;
      await refresh();
      onKeys?.(keys.length);
      newName = suggestKeyName(keys.map((k) => k.name));
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
    } finally {
      creating = false;
    }
  }

  async function pick(name: string): Promise<void> {
    chosen = name;
    error = null;
    await loadTrust();
  }

  async function saveTrust(): Promise<void> {
    if (!chosen || !host.saveTrustFile) return;
    error = null;
    try {
      const w = await host.saveTrustFile(chosen);
      if (w) {
        wrote = w;
        onTrustSaved?.();
      }
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }

  async function copy(id: string, text: string): Promise<void> {
    if (!(await copyText(text))) {
      error = NO_CLIPBOARD;
      return;
    }
    copied = id;
    setTimeout(() => {
      if (copied === id) copied = null;
    }, 1500);
  }

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      onClose();
    }
  }

  const STEPS = ["Create a key", "Trust it on PCs", "Publish and check"] as const;
</script>

<div class="modal-backdrop" role="presentation" out:leave|global onclick={(e) => e.target === e.currentTarget && onClose()}>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div class="modal signing" role="dialog" tabindex="-1" aria-modal="true" aria-labelledby="{uid}-title" use:dialogBox={{ onClose: onClose }} bind:this={dialog} onkeydown={onKeydown}>
    <h3 id="{uid}-title">Set up signing</h3>
    <p class="muted">PCs only run packages signed by a key they trust. Three steps, once per key.</p>

    <ol class="wizard-steps" aria-label="Steps">
      {#each STEPS as label, i (label)}
        <li>
          <button class:active={step === i} class:done={i === 0 ? !!trust : i === 1 ? !!wrote : false} aria-current={step === i ? "step" : undefined} onclick={() => (step = i)}>
            <span class="wizard-num" aria-hidden="true">{#if (i === 0 && trust) || (i === 1 && wrote)}<Icon name="check" size={12} />{:else}{i + 1}{/if}</span>{label}
          </button>
        </li>
      {/each}
    </ol>

    {#if error}<p class="field-error" role="alert">{error}</p>{/if}

    {#if !managed}
      <section class="wizard-body" aria-label="Signing from the command line">
        <p>Creating and using signing keys needs the desktop app. In browser dev mode, use the command-line compiler:</p>
        <ol class="cli-steps">
          {#each cliSigningSteps("dev", sourceName) as line, i (i)}
            <li><code>{line}</code></li>
          {/each}
        </ol>
        <p class="hint">The key goes to your user folder (<code>%APPDATA%\gembarq\keys</code> or <code>~/.config/gembarq/keys</code>). Copy <code>dev.trusted_keys.toml</code> to each PC as <code>trusted_keys.toml</code>.</p>
      </section>
    {:else if step === 0}
      <section class="wizard-body" aria-label="Create a key">
        {#if keys.length > 0}
          <fieldset class="key-list">
            <legend>Your keys</legend>
            {#each keys as k (k.name)}
              <label class="key-row">
                <input type="radio" name="{uid}-key" value={k.name} checked={chosen === k.name} onchange={() => pick(k.name)} />
                <b>{k.name}</b><code class="muted">{k.keyId}</code>
              </label>
            {/each}
          </fieldset>
        {:else}
          <p>You have no signing key yet. Create one: a name for the line or team it signs for is enough.</p>
        {/if}
        <form class="row key-create" onsubmit={create}>
          <label class="grow">New key name
            <input bind:value={newName} aria-invalid={newName !== "" && !!nameProblem} spellcheck="false" autocomplete="off" />
          </label>
          <button class="primary" type="submit" disabled={!!nameProblem || creating}>{creating ? "Creating…" : "Create key"}</button>
        </form>
        {#if newName !== "" && nameProblem}<p class="hint">{nameProblem}</p>{/if}
        {#if trust}
          <div class="key-facts" role="status">
            <p><Icon name="check" size={14} /> Key <b>{trust.name}</b> · <code>{trust.keyId}</code></p>
            <p class="hint">Secret key: <code>{trust.keyFile}</code>. It stays on this computer: never commit it, email it or copy it to a PC. Back it up somewhere safe; if it is lost, you need a new key on every PC.</p>
          </div>
        {/if}
        {#if folder}<p class="hint">Keys live in <code>{folder}</code>, outside every project.</p>{/if}
      </section>
    {:else if step === 1}
      <section class="wizard-body" aria-label="Trust it on PCs">
        {#if !trust}
          <p>Create or pick a key in step 1 first.</p>
        {:else}
          <p>On each PC, next to <code>instancer.toml</code> (<code>{INSTANCER_CONFIG_DIRS.windows}</code> on Windows, <code>{INSTANCER_CONFIG_DIRS.linux}</code> on Linux):</p>
          <div class="trust-step">
            <h4>a. Add the public key to <code>trusted_keys.toml</code></h4>
            <p class="hint">Write it to a USB stick or a shared folder and copy it over. If the folder already has a <code>trusted_keys.toml</code>, Studio adds the key and keeps the others. The file holds only the public half, so it is safe to share.</p>
            <div class="row">
              {#if host.saveTrustFile}<button class="btn" onclick={saveTrust}><Icon name="save" size={14} /> Save trusted_keys.toml to a folder…</button>{/if}
              <button class="btn" onclick={() => trust && void copy("keys", trust.trustedKeysToml)}><Icon name="copy" size={14} /> {copied === "keys" ? "Copied" : "Copy the text"}</button>
            </div>
            {#if wrote}
              <p class="hint wrote" role="status"><Icon name="check" size={13} /> {wrote.added ? "Added the key to" : "Already listed in"} <code>{wrote.path}</code> ({wrote.keys} key{wrote.keys === 1 ? "" : "s"}).</p>
            {/if}
            <pre class="snippet" aria-label="trusted_keys.toml">{trust.trustedKeysToml}</pre>
          </div>
          <div class="trust-step">
            <h4>b. Turn on signed packages in <code>instancer.toml</code></h4>
            <p class="hint">Replace its <code>[trust]</code> table with this. To trust more than one key, list every key id.</p>
            <div class="row"><button class="btn" onclick={() => void copy("instancer", instancerToml)}><Icon name="copy" size={14} /> {copied === "instancer" ? "Copied" : "Copy the lines"}</button></div>
            <pre class="snippet" aria-label="instancer.toml [trust]">{instancerToml}</pre>
          </div>
          <p class="hint">Restart Gembarq Instancer after changing these files.</p>
        {/if}
      </section>
    {:else}
      <section class="wizard-body" aria-label="Publish and check">
        <ol class="plain-steps">
          <li>Open <b>Publish…</b>, pick the LAN share your PCs poll, and choose <b>{trust?.name ?? "your key"}</b> under “Sign with”.</li>
          <li>Leave “Next sequence number automatically” on: a PC never goes back to a lower sequence number.</li>
          <li>At its next poll, the PC loads the package. A signed package runs without the “UNSIGNED DEV PACKAGE” pill, and its log records its trust level.</li>
        </ol>
        <h4>If a PC refuses the package</h4>
        <dl class="trouble">
          {#each SIGNING_TROUBLE as t (t.symptom)}
            <dt>{t.symptom}</dt>
            <dd>{t.fix}</dd>
          {/each}
        </dl>
      </section>
    {/if}

    <div class="actions">
      {#if managed && step > 0}<button onclick={() => step--}>Back</button>{/if}
      <span class="spacer"></span>
      <button onclick={onClose}>Close</button>
      {#if managed && step < 2}
        <button class="primary" disabled={step === 0 && !trust} onclick={() => step++}>Next</button>
      {:else if managed && onPublish}
        <button class="primary" onclick={onPublish}><Icon name="publish" size={14} /> Publish…</button>
      {/if}
    </div>
  </div>
</div>
