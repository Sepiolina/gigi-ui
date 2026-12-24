<script lang="ts">
  import type { StudioHost, TestServer, TestSignIn } from "../host.js";
  import { addressProblem, sameServer } from "../model/connections.js";

  /**
   * Where a connection's requests go while the author tries them (A-52): a test server's address
   * and key. Both stay on this computer; the key is never shown again.
   */
  interface Props {
    host: StudioHost;
    filePath: string;
    api: string;
    /** The address the app itself uses, if it can be read. */
    appAddress: string;
    /** The saved one, to change it. */
    now: TestServer | null;
    onSaved: (s: TestServer) => void;
    onRemoved?: () => void;
    onCancel: () => void;
  }

  let { host, filePath, api, appAddress, now, onSaved, onRemoved, onCancel }: Props = $props();
  const uid = $props.id();
  // The form starts from what was saved and is then the author's.
  // svelte-ignore state_referenced_locally
  const was = now;
  let address = $state(was?.address ?? "");
  let kind = $state<TestSignIn["kind"]>(was?.signIn.kind ?? "none");
  let header = $state(was?.signIn.kind === "header" ? was.signIn.name : "X-Api-Key");
  let user = $state(was?.signIn.kind === "basic" ? was.signIn.user : "");
  let key = $state("");
  const keyWord = $derived(({ none: "key", header: "key", bearer: "token", basic: "password" } as const)[kind]);
  let isTest = $state(was !== null);
  let tried = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);

  /** The saved key goes only to the server it was typed for. */
  const keeps = $derived(was?.hasKey === true && sameServer(was.address, address));
  const bad = $derived({
    address: addressProblem(address, false),
    header: kind === "header" && !/^[\w-]+$/.test(header.trim()) ? "Use letters, digits, _ and - only." : null,
    key: kind !== "none" && !key.trim() && !keeps ? (was?.hasKey ? `This is another server, so type its ${keyWord}.` : `Type the ${keyWord}.`) : null,
    // A colon ends the user name on its way to the server.
    user: kind === "basic" && (!user.trim() || user.includes(":")) ? "Type the user name. It has no colon." : null,
    isTest: isTest ? null : "Confirm this first.",
  });
  const sameAsApp = $derived(appAddress !== "" && sameServer(appAddress, address));

  async function save(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    tried = true;
    error = null;
    if (busy || Object.values(bad).some((p) => p !== null)) return;
    busy = true;
    try {
      const signIn: TestSignIn = kind === "header" ? { kind, name: header.trim() } : kind === "basic" ? { kind, user: user.trim() } : { kind };
      onSaved(await host.setTestServer!(filePath, { api, address: address.trim(), signIn, ...(key.trim() ? { key: key.trim() } : {}), isTest }));
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    } finally {
      busy = false;
      key = "";
    }
  }

  async function forget(): Promise<void> {
    try {
      await host.removeTestServer!(filePath, api);
      onRemoved?.();
    } catch (e) {
      error = e instanceof Error ? e.message : String(e);
    }
  }
</script>

{#snippet problem(k: string, text: string | null)}
  {#if tried && text}<p id="{uid}-{k}" class="field-error" role="alert">{text}</p>{/if}
{/snippet}

<form onsubmit={save} novalidate autocomplete="off">
  <p class="muted">While you try things out, Studio sends the requests of {api} here. Your app does not change.</p>
  <label>
    Address of the test server
    <input bind:value={address} placeholder="http://erp-test.local:8080" aria-invalid={tried && bad.address !== null} aria-describedby="{uid}-address" spellcheck="false" />
  </label>
  {@render problem("address", bad.address)}
  {#if sameAsApp}<p class="live-warning" role="status">Your app uses this address too. Make sure no real work runs on it.</p>{/if}
  <label>
    Sign-in
    <select value={kind} onchange={(e) => (kind = e.currentTarget.value as TestSignIn["kind"])}>
      <option value="none">None</option>
      <option value="header">A key in a header</option>
      <option value="bearer">A token (Authorization: Bearer)</option>
      <option value="basic">A user name and password</option>
    </select>
  </label>
  {#if kind === "header"}
    <label>Name of the header<input bind:value={header} aria-invalid={tried && bad.header !== null} aria-describedby="{uid}-header" spellcheck="false" /></label>
    {@render problem("header", bad.header)}
  {/if}
  {#if kind === "basic"}
    <label>User name<input bind:value={user} aria-invalid={tried && bad.user !== null} aria-describedby="{uid}-user" autocomplete="off" spellcheck="false" /></label>
    {@render problem("user", bad.user)}
  {/if}
  {#if kind !== "none"}
    <label>
      {kind === "basic" ? "Password" : kind === "bearer" ? "Token" : "Key"}
      <input type="password" bind:value={key} placeholder={keeps ? "Saved. Type to replace it" : ""} autocomplete="new-password" aria-invalid={tried && bad.key !== null} aria-describedby="{uid}-key {uid}-key-help" />
    </label>
    {@render problem("key", bad.key)}
    <p id="{uid}-key-help" class="muted small">Kept in your own folder on this computer. It never goes into the app, its mock data or a log.</p>
  {/if}
  <label><input type="checkbox" bind:checked={isTest} aria-invalid={tried && !isTest} /> This is a test server. No real work runs on it.</label>
  {@render problem("isTest", bad.isTest)}
  {#if error}<p class="field-error" role="alert">{error}</p>{/if}
  <div class="actions">
    {#if was && onRemoved}<button type="button" class="push-left" onclick={() => void forget()}>Forget this server</button>{/if}
    <button type="button" onclick={onCancel}>Cancel</button>
    <button type="submit" class="primary" disabled={busy}>Save</button>
  </div>
</form>
