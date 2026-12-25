<script lang="ts">
  import { errorText, tr } from "../i18n/index.js";
  import Words from "./Words.svelte";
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
  import { copyText, noClipboard } from "./clipboard.js";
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
      error = errorText(e);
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
      error = errorText(err);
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
      error = errorText(e);
    }
  }

  async function copy(id: string, text: string): Promise<void> {
    if (!(await copyText(text))) {
      error = noClipboard();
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

  const STEPS = $derived([tr("Create a key"), tr("Trust it on PCs"), tr("Publish and check")] as const);
</script>

<div class="modal-backdrop" role="presentation" out:leave|global onclick={(e) => e.target === e.currentTarget && onClose()}>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div class="modal signing" role="dialog" tabindex="-1" aria-modal="true" aria-labelledby="{uid}-title" use:dialogBox={{ onClose: onClose }} bind:this={dialog} onkeydown={onKeydown}>
    <h3 id="{uid}-title">{tr("Set up signing")}</h3>
    <p class="muted">{tr("PCs only run packages signed by a key they trust. Three steps, once per key.")}</p>

    <ol class="wizard-steps" aria-label={tr("Steps")}>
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
      <section class="wizard-body" aria-label={tr("Signing from the command line")}>
        <p>{tr("Creating and using signing keys needs the desktop app. In browser dev mode, use the command-line compiler:")}</p>
        <ol class="cli-steps">
          {#each cliSigningSteps("dev", sourceName) as line, i (i)}
            <li><code>{line}</code></li>
          {/each}
        </ol>
        <p class="hint"><Words text="The key goes to your user folder (`%APPDATA%\gembarq\keys` or `~/.config/gembarq/keys`). Copy `dev.trusted_keys.toml` to each PC as `trusted_keys.toml`." /></p>
      </section>
    {:else if step === 0}
      <section class="wizard-body" aria-label={tr("Create a key")}>
        {#if keys.length > 0}
          <fieldset class="key-list">
            <legend>{tr("Your keys")}</legend>
            {#each keys as k (k.name)}
              <label class="key-row">
                <input type="radio" name="{uid}-key" value={k.name} checked={chosen === k.name} onchange={() => pick(k.name)} />
                <b>{k.name}</b><code class="muted">{k.keyId}</code>
              </label>
            {/each}
          </fieldset>
        {:else}
          <p>{tr("You have no signing key yet. Create one: a name for the line or team it signs for is enough.")}</p>
        {/if}
        <form class="row key-create" onsubmit={create}>
          <label class="grow">{tr("New key name")}
            <input bind:value={newName} aria-invalid={newName !== "" && !!nameProblem} spellcheck="false" autocomplete="off" />
          </label>
          <button class="primary" type="submit" disabled={!!nameProblem || creating}>{creating ? tr("Creating…") : tr("Create key")}</button>
        </form>
        {#if newName !== "" && nameProblem}<p class="hint">{nameProblem}</p>{/if}
        {#if trust}
          <div class="key-facts" role="status">
            <p><Icon name="check" size={14} /> <Words text={"Key **{1}** · `{2}`"} values={[trust.name, trust.keyId]} /></p>
            <p class="hint"><Words text={"Secret key: `{1}`. It stays on this computer: never commit it, email it or copy it to a PC. Back it up somewhere safe; if it is lost, you need a new key on every PC."} values={[trust.keyFile]} /></p>
          </div>
        {/if}
        {#if folder}<p class="hint"><Words text={"Keys live in `{1}`, outside every project."} values={[folder]} /></p>{/if}
      </section>
    {:else if step === 1}
      <section class="wizard-body" aria-label={tr("Trust it on PCs")}>
        {#if !trust}
          <p>{tr("Create or pick a key in step 1 first.")}</p>
        {:else}
          <p><Words text={"On each PC, next to `instancer.toml` (`{1}` on Windows, `{2}` on Linux):"} values={[INSTANCER_CONFIG_DIRS.windows, INSTANCER_CONFIG_DIRS.linux]} /></p>
          <div class="trust-step">
            <h4><Words text="a. Add the public key to `trusted_keys.toml`" /></h4>
            <p class="hint"><Words text="Write it to a USB stick or a shared folder and copy it over. If the folder already has a `trusted_keys.toml`, Studio adds the key and keeps the others. The file holds only the public half, so it is safe to share." /></p>
            <div class="row">
              {#if host.saveTrustFile}<button class="btn" onclick={saveTrust}><Icon name="save" size={14} /> {tr("Save trusted_keys.toml to a folder…")}</button>{/if}
              <button class="btn" onclick={() => trust && void copy("keys", trust.trustedKeysToml)}><Icon name="copy" size={14} /> {copied === "keys" ? tr("Copied") : tr("Copy the text")}</button>
            </div>
            {#if wrote}
              <p class="hint wrote" role="status"><Icon name="check" size={13} /> <Words text={wrote.added ? "Added the key to `{1}`. Keys in it: {2}." : "The key is already in `{1}`. Keys in it: {2}."} values={[wrote.path, wrote.keys]} /></p>
            {/if}
            <pre class="snippet" aria-label={tr("trusted_keys.toml")}>{trust.trustedKeysToml}</pre>
          </div>
          <div class="trust-step">
            <h4><Words text="b. Turn on signed packages in `instancer.toml`" /></h4>
            <p class="hint"><Words text="Replace its `[trust]` table with this. To trust more than one key, list every key id." /></p>
            <div class="row"><button class="btn" onclick={() => void copy("instancer", instancerToml)}><Icon name="copy" size={14} /> {copied === "instancer" ? tr("Copied") : tr("Copy the lines")}</button></div>
            <pre class="snippet" aria-label={tr("instancer.toml [trust]")}>{instancerToml}</pre>
          </div>
          <p class="hint">{tr("Restart Gembarq Instancer after changing these files.")}</p>
        {/if}
      </section>
    {:else}
      <section class="wizard-body" aria-label={tr("Publish and check")}>
        <ol class="plain-steps">
          <li><Words text={"Open **Publish…**, pick the LAN share your PCs poll, and choose **{1}** under “Sign with”."} values={[trust?.name ?? tr("your key")]} /></li>
          <li>{tr("Leave “Next sequence number automatically” on: a PC never goes back to a lower sequence number.")}</li>
          <li>{tr("At its next poll, the PC loads the package. A signed package runs without the “UNSIGNED DEV PACKAGE” pill, and its log records its trust level.")}</li>
        </ol>
        <h4>{tr("If a PC refuses the package")}</h4>
        <dl class="trouble">
          {#each SIGNING_TROUBLE as t (t.symptom)}
            <dt>{t.symptom}</dt>
            <dd>{t.fix}</dd>
          {/each}
        </dl>
      </section>
    {/if}

    <div class="actions">
      {#if managed && step > 0}<button onclick={() => step--}>{tr("Back")}</button>{/if}
      <span class="spacer"></span>
      <button onclick={onClose}>{tr("Close")}</button>
      {#if managed && step < 2}
        <button class="primary" disabled={step === 0 && !trust} onclick={() => step++}>{tr("Next")}</button>
      {:else if managed && onPublish}
        <button class="primary" onclick={onPublish}><Icon name="publish" size={14} /> {tr("Publish…")}</button>
      {/if}
    </div>
  </div>
</div>
