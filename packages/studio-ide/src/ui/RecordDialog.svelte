<script lang="ts">
  import { errorText, tr } from "../i18n/index.js";
  import Words from "./Words.svelte";
  import { untrack } from "svelte";
  import { nameWords } from "../model/catalog.js";
  import { callMatch } from "../model/connections.js";
  import { queryText, statusWords, type RecordedCall } from "../preview/call-detail.js";
  import Modal from "./Modal.svelte";

  /** Shows a test server's answer before it is saved next to the app as mock data (A-52). */
  interface Props {
    call: RecordedCall;
    /** Path of the request as the app has it (`/items/{serial}`). */
    pathPattern: string;
    /** Scenarios of the mocks file. */
    scenarios: readonly string[];
    scenario: string;
    fileName: string;
    /** Resolves to why it was not saved, or `null`. */
    save: (call: RecordedCall, scenario: string, match: Readonly<Record<string, string>>) => Promise<string | null>;
    onClose: () => void;
  }

  let { call, pathPattern, scenarios, scenario, fileName, save, onClose }: Props = $props();
  const match = $derived(callMatch(call, pathPattern));
  const special = $derived(Object.keys(match).length > 0);
  let into = $state(untrack(() => scenario));
  let only = $state(true);
  let text = $state(untrack(() => (typeof call.rule.body === "string" ? call.rule.body : JSON.stringify(call.rule.body, null, 2))));
  let error = $state<string | null>(null);
  let busy = $state(false);
  const plain = $derived(typeof call.rule.body === "string");
  const status = $derived(call.rule.status ?? 200);

  async function submit(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    error = null;
    let body: unknown = text;
    if (!plain) {
      try {
        body = JSON.parse(text);
      } catch {
        error = tr("The answer is no longer valid JSON. Check your last change.");
        return;
      }
    }
    busy = true;
    try {
      error = await save({ ...call, rule: { ...call.rule, body } }, into, special && only ? match : {});
    } catch (e) {
      error = errorText(e);
    } finally {
      busy = false;
    }
    if (!error) onClose();
  }
</script>

<Modal title={tr("Keep as mock answer")} kind="connect live-dialog" {onClose}>
  <form onsubmit={submit} novalidate>
    <p>{tr("Preview then answers “{1}” with this, without the server.", nameWords(call.key.split(".")[1] ?? call.key))}</p>
    <label>
      <span>{tr("Answer: {1}, {2}", status, statusWords(status))}</span>
      <textarea class="mono sample" rows="10" spellcheck="false" bind:value={text}></textarea>
    </label>
    <p class="live-warning"><Words text={"This is saved in `{1}` next to the app, and goes wherever the project goes. Replace names, serial numbers and other private data first."} values={[fileName]} /></p>
    <label>
      {tr("Scenario")}
      <select bind:value={into}>{#each scenarios as s (s)}<option value={s}>{s}</option>{/each}</select>
    </label>
    {#if special}
      <label><input type="checkbox" bind:checked={only} /> {tr("Only for this one:")} <code>{call.path}{Object.keys(call.query).length ? `?${queryText(call.query)}` : ""}</code></label>
    {/if}
    {#if error}<p class="field-error" role="alert">{error}</p>{/if}
    <div class="actions">
      <button type="button" onclick={onClose}>{tr("Cancel")}</button>
      <button type="submit" class="primary" disabled={busy}>{tr("Save mock answer")}</button>
    </div>
  </form>
</Modal>
