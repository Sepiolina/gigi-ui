<script lang="ts">
  /** Picks a PDF or picture for a setting: one from the app's folder, or a new one (A-56). */
  import { errorText, tr } from "../i18n/index.js";
  import Words from "./Words.svelte";
  import { assetPath } from "@gembarq/runtime-svelte";
  import { ASSET_WORDS, isAssetKind, sizeWords, type AssetKind } from "../model/assets.js";
  import { plainWords, wordsSrc } from "../model/starters.js";
  import { getAssetShelf } from "./asset-shelf.svelte.js";
  import Icon from "./Icon.svelte";
  import PopButton from "./PopButton.svelte";

  interface Props {
    kind: AssetKind;
    /** Source of the setting now. */
    src: string | null;
    disabled?: boolean;
    /** Only the file's name on the button, for the canvas bar. */
    short?: boolean;
    onPick: (src: string) => void;
  }

  let { kind, src, disabled = false, short = false, onPick }: Props = $props();
  const shelf = getAssetShelf();
  const words = $derived(ASSET_WORDS[kind]);
  const named = $derived(src === null ? null : plainWords(src));
  const now = $derived(named ? assetPath(named) : null);
  const files = $derived((shelf?.files ?? []).filter((f) => isAssetKind(f.path, kind)));
  const missing = $derived(now !== null && shelf?.files != null && !shelf.files.some((f) => f.path === now));
  let open = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let input = $state<HTMLInputElement | undefined>(undefined);

  $effect(() => {
    if (!open) return;
    error = null;
    void shelf?.refresh();
  });

  function pick(path: string): void {
    open = false;
    if (path !== now) onPick(wordsSrc(path));
  }

  async function add(file: File | undefined): Promise<void> {
    if (!file || !shelf || busy) return;
    busy = true;
    error = null;
    try {
      pick(await shelf.add(kind, file));
    } catch (e) {
      error = errorText(e);
    } finally {
      busy = false;
      if (input) input.value = "";
    }
  }
</script>

{#if shelf}
  <span class="asset-pick" class:missing>
    <PopButton label={words.pick} title={now ?? words.pick} kind={short ? "asset-btn small" : "asset-btn"} panel="asset-panel" {disabled} bind:open>
      {#snippet button()}<Icon name={kind === "pdf" ? "log" : "image"} size={14} /><span class="asset-name">{now ? now.split("/").pop() : `${words.pick}…`}</span>{/snippet}
      <p class="asset-title">{words.pick}</p>
      {#if shelf.files === null}
        <p class="muted">{tr("Files can't be added here. Open the app in the desktop Studio.")}</p>
      {:else}
        {#if files.length > 0}
          <ul class="asset-list" aria-label={tr("Files in this app")}>
            {#each files as f (f.path)}
              <li>
                <button type="button" class="asset-item" aria-pressed={f.path === now} onclick={() => pick(f.path)}>
                  <Icon name={kind === "pdf" ? "log" : "image"} size={14} /><span class="asset-name">{f.path}</span><small>{sizeWords(f.size)}</small>
                </button>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="muted">{tr("This app has no {1} yet.", words.one)}</p>
        {/if}
        <button type="button" class="btn primary" disabled={busy} onclick={() => input?.click()}><Icon name="plus" size={14} /> {busy ? tr("Adding…") : tr("Add a {1} from this computer…", words.one)}</button>
        <p class="muted asset-note"><Words text="It is copied into the app's **assets** folder and packed with the app." /></p>
      {/if}
      {#if error}<p class="error" role="alert">{error}</p>{/if}
      <input bind:this={input} type="file" accept={words.accept} aria-label={tr("{1} file", words.one)} hidden onchange={(e) => void add(e.currentTarget.files?.[0])} />
    </PopButton>
    {#if missing && !short}<small class="asset-missing" role="status">{tr("{1} is not in the app's assets folder.", now ?? "")}</small>{/if}
  </span>
{/if}
