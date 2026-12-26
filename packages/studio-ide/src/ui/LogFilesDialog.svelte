<script lang="ts">
  import { untrack } from "svelte";
  import { tr } from "../i18n/index.js";
  import {
    AMOUNT_WORDS, DATE_WORDS, EXAMPLE_PC, PC_PLACEHOLDER, PLACE_WORDS, exampleFile, folderTrouble, logSetupLines, prefixTrouble, sampleLines, spaceMb,
    type LogAmount, type LogDates, type LogPlace, type LogSetup, type LogSpace,
  } from "../model/log-setup.js";
  import type { IconName } from "./icons.js";
  import Icon from "./Icon.svelte";
  import Modal from "./Modal.svelte";
  import { fold } from "./motion.js";
  import { loadLogSetup, saveLogSetup } from "./prefs.js";
  import Snippet from "./Snippet.svelte";
  import Words from "./Words.svelte";

  /** Where a client PC keeps its log files and how much it writes, as lines for its `instancer.toml` (A-75). */
  let { onClose }: { onClose: () => void } = $props();
  const uid = $props.id();

  let setup = $state.raw<LogSetup>(untrack(() => loadLogSetup()));
  function set(part: Partial<LogSetup>): void {
    setup = { ...setup, ...part };
    saveLogSetup(setup);
  }

  const PLACES: readonly [LogPlace, IconName][] = [["usual", "folder"], ["pc", "disk"], ["shared", "server"]];
  const typed = $derived(setup.place === "shared" ? setup.sharedFolder : setup.pcFolder);
  const trouble = $derived(folderTrouble(setup));
  const badPrefix = $derived(prefixTrouble(setup));
  const wrong = $derived(trouble?.stop === true || badPrefix !== null);
  const lines = $derived(wrong ? null : logSetupLines(setup));
</script>

<Modal title={tr("Log files on the client PC")} kind="log-files" {onClose}>
  <p class="muted">{tr("Every PC keeps a file of what the app did and what went wrong. Choose where it goes and how much it holds.")}</p>

  <div class="log-sides">
    <div>
      <h4 id="{uid}-place">{tr("Where")}</h4>
      <div class="log-places" role="radiogroup" aria-labelledby="{uid}-place">
        {#each PLACES as [id, icon] (id)}
          <button type="button" role="radio" class="log-place" aria-checked={setup.place === id} onclick={() => set({ place: id })}>
            <span class="log-picture"><Icon name={icon} size={18} /></span>
            <b>{PLACE_WORDS[id].label}</b><small>{PLACE_WORDS[id].help}</small>
          </button>
        {/each}
      </div>
      {#if setup.place !== "usual"}
        <div class="log-folder" transition:fold>
          <label for="{uid}-folder">{setup.place === "shared" ? tr("Address of the shared folder") : tr("Folder")}</label>
          <input id="{uid}-folder" class="mono-input" value={typed} oninput={(e) => set(setup.place === "shared" ? { sharedFolder: e.currentTarget.value } : { pcFolder: e.currentTarget.value })} aria-invalid={trouble?.stop ? "true" : undefined} aria-describedby={trouble ? `${uid}-trouble` : undefined} spellcheck="false" autocomplete="off" />
          {#if trouble}<p id="{uid}-trouble" class={trouble.stop ? "error" : "log-warn"} role={trouble.stop ? "alert" : "status"}>{trouble.text}</p>{/if}
          {#if setup.place === "shared"}
            <div class="log-names" transition:fold>
              <label>{tr("In front of the file name")}
                <input class="mono-input" value={setup.prefix} placeholder={tr("nothing")} title={tr("{1} becomes the id of each PC.", PC_PLACEHOLDER)} oninput={(e) => set({ prefix: e.currentTarget.value })} aria-invalid={badPrefix ? "true" : undefined} spellcheck="false" autocomplete="off" /></label>
              <label>{tr("New folder")}
                <select value={setup.newFolder} onchange={(e) => set({ newFolder: e.currentTarget.value as LogDates })}>
                  {#each Object.keys(DATE_WORDS) as LogDates[] as d (d)}<option value={d}>{DATE_WORDS[d]}</option>{/each}
                </select></label>
            </div>
            {#if badPrefix}<p class="error" role="alert">{badPrefix}</p>{/if}
          {/if}
        </div>
      {/if}

      <h4 id="{uid}-amount">{tr("How much to write")}</h4>
      <div class="log-row">
        <div class="segmented" role="radiogroup" aria-labelledby="{uid}-amount">
          {#each Object.keys(AMOUNT_WORDS) as LogAmount[] as a (a)}
            <button type="button" role="radio" class:active={setup.amount === a} aria-checked={setup.amount === a} onclick={() => set({ amount: a })}>{AMOUNT_WORDS[a].label}</button>
          {/each}
        </div>
        <label class="log-space">{tr("Use at most")}
          <select value={setup.space} onchange={(e) => set({ space: e.currentTarget.value as LogSpace })}>
            {#each ["small", "normal", "large"] as const as s (s)}<option value={s}>{spaceMb(s) >= 1000 ? tr("{1} GB", spaceMb(s) / 1000) : tr("{1} MB", spaceMb(s))}</option>{/each}
          </select>
        </label>
      </div>
      <p class="muted small">{AMOUNT_WORDS[setup.amount].help} {tr("When the space is used up, the oldest lines go.")}</p>
      <label class="log-json"><input type="checkbox" checked={setup.json} onchange={(e) => set({ json: e.currentTarget.checked })} />{tr("Write JSON, for a program that collects logs")}</label>
    </div>
    <div class="log-result">
      <h4>{tr("On each PC")}</h4>
      {#if lines}
        <p class="hint"><Words text="Put these lines in `instancer.toml`, in place of a `[log]` part that is already there, and start Gembarq Instancer again." /></p>
        <div class="log-lines"><Snippet text={lines} /></div>
        {#if setup.place === "shared"}<p class="muted small">{tr("Each PC also keeps its own log file. While the shared folder is away, the lines wait on the PC and are sent once it is back.")}</p>
        {:else if setup.place === "pc"}<p class="muted small">{tr("If the folder is away, such as when the network is down, the app still starts and the log goes to the usual folder.")}</p>{/if}
      {:else if wrong}
        <p class="muted">{tr("The lines show here once the folder is right.")}</p>
      {:else}
        <p class="log-done"><Icon name="check" size={14} />{tr("Nothing to do. Every PC starts out like this.")}</p>
      {/if}
    </div>
  </div>

  <div class="log-look">
    <p class="log-path"><Icon name="log" size={14} /><span>{tr("On PC {1}", EXAMPLE_PC)}</span> <code data-testid="log-path">{wrong ? "…" : exampleFile(setup)}</code></p>
    <ol aria-label={tr("Lines in the file")}>
      {#each sampleLines(setup) as l (l.key)}<li class:away={!l.written} aria-hidden={!l.written}>{l.text}</li>{/each}
    </ol>
  </div>
  <div class="actions"><button type="button" class="primary" onclick={onClose}>{tr("Done")}</button></div>
</Modal>
