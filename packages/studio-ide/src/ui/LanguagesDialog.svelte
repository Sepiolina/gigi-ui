<script lang="ts">
  import { tr } from "../i18n/index.js";
  import Words from "./Words.svelte";
  import type { EditCommand, ViewModel } from "@gembarq/ir-types/edit";
  import { languageName } from "@gembarq/runtime-core";
  import { untrack } from "svelte";
  import { LANGUAGE_CODES, languageLabel, mainLanguage, openTexts, setLanguageCommand, speaksBuiltin, translateCommand, translationRows, translationTrouble, wordKey, type TranslationRow } from "../model/languages.js";
  import Icon from "./Icon.svelte";
  import Modal from "./Modal.svelte";

  /** The texts of the app in other languages, one language at a time (A-68). */
  interface Props {
    view: ViewModel;
    readOnly: boolean;
    run: (cmd: EditCommand) => Promise<string | null>;
    /** Shows only the texts with this in them, at first. */
    find?: string;
    /** The language to show first. */
    language?: string | null;
    /** Told which language is open, to come back to it. */
    onLanguage?: (code: string) => void;
    onClose: () => void;
  }

  let { view, readOnly, run, find = "", language = null, onLanguage, onClose }: Props = $props();
  const uid = $props.id();

  const main = $derived(mainLanguage(view));
  const codes = $derived((view.languages ?? []).map((l) => l.code));
  let picked = $state(untrack(() => language));
  const code = $derived(picked !== null && codes.includes(picked) ? picked : (codes[0] ?? null));
  let search = $state(untrack(() => find));
  let onlyOpen = $state(false);
  /** Stay in the list while "Only what is missing" is on, so a row does not leave under the cursor. */
  let keep = $state.raw<ReadonlySet<string>>(new Set());
  let removing = $state(false);
  let error = $state<string | null>(null);
  let word = $state("");
  let wordText = $state("");
  let list = $state<HTMLElement | undefined>(undefined);

  const rows = $derived(code === null ? { texts: [], others: [] } : translationRows(view, code));
  const shown = $derived.by(() => {
    const q = search.trim().toLowerCase();
    const fits = (r: TranslationRow): boolean => q === "" || `${r.text}\n${r.translation}`.toLowerCase().includes(q);
    return rows.texts.filter((r) => fits(r) && (!onlyOpen || keep.has(r.key) || (r.needed && r.translation === "")));
  });
  /** The words from elsewhere: open when there are some. After that it is up to the author. */
  let othersOpen = $state(untrack(() => rows.others.length > 0));
  const left = $derived(code === null ? 0 : openTexts(view, code));

  function show(next: string): void {
    picked = next;
    removing = false;
    error = null;
    keep = new Set();
    if (rows.others.length > 0) othersOpen = true;
    onLanguage?.(next);
  }

  async function add(next: string): Promise<void> {
    error = await run({ kind: "set_translations", language: next, texts: [] });
    if (error === null) show(next);
  }

  async function save(r: TranslationRow, to: string): Promise<void> {
    if (code === null || to.trim() === r.translation) return;
    const trouble = translationTrouble(r.text, to);
    if (trouble?.bad) {
      error = trouble.text;
      return;
    }
    keep = new Set([...keep, r.key]);
    error = await run(translateCommand(code, r.key, to));
  }

  async function addWord(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (code === null) return;
    error = await run(translateCommand(code, wordKey(word), wordText));
    if (error === null) word = wordText = "";
  }

  async function remove(): Promise<void> {
    const l = view.languages?.find((x) => x.code === code);
    const version = view.app?.node.version;
    if (!l || version === undefined) return;
    removing = false;
    error = await run({ kind: "delete_node", node: { path: `language:${l.code}`, version } });
  }

  /** Enter goes to the next text, as in a table. */
  function onKey(e: KeyboardEvent): void {
    if (e.key !== "Enter" || e.isComposing) return;
    e.preventDefault();
    const all = [...(list?.querySelectorAll("input") ?? [])];
    const next = all[all.indexOf(e.currentTarget as HTMLInputElement) + (e.shiftKey ? -1 : 1)];
    if (next) next.focus();
    else (e.currentTarget as HTMLInputElement).blur();
  }
</script>

{#snippet row(r: TranslationRow)}
  {@const trouble = translationTrouble(r.text, r.translation)}
  <li class="tr-row" class:open={r.needed && r.translation === ""}>
    <span class="tr-text">{r.text}{#if r.station && view.stations.length > 1}<small>{r.station}</small>{/if}</span>
    <span class="tr-field">
      <input
        lang={code}
        dir="auto"
        aria-label={r.text}
        value={r.translation}
        disabled={readOnly}
        placeholder={r.needed ? tr("Not translated yet") : tr("Same as the text")}
        spellcheck="false"
        autocomplete="off"
        onkeydown={onKey}
        onchange={(e) => void save(r, e.currentTarget.value)}
      />
      {#if trouble}<small class="tr-trouble">{trouble.text}</small>{/if}
    </span>
  </li>
{/snippet}

<Modal title={tr("Languages")} kind="languages" {onClose}>
  <p class="muted lang-intro">{tr("Operators read the app in their own language. What the app keeps and sends stays the same in every one.")}</p>
  <div class="lang-bar">
    <label class="lang-main" for="{uid}-main">{tr("The app is written in")}
      <select id="{uid}-main" disabled={readOnly || !view.app} value={main} onchange={(e) => view.app && void run(setLanguageCommand(view.app, e.currentTarget.value)).then((err) => (error = err))}>
        {#each [...new Set([main, ...LANGUAGE_CODES])].filter((c) => c === main || !codes.includes(c)) as c (c)}<option value={c}>{languageLabel(c)}</option>{/each}
      </select>
    </label>
    <label for="{uid}-add">{tr("Translate it into")}
      <select id="{uid}-add" disabled={readOnly} value="" onchange={(e) => { const c = e.currentTarget.value; e.currentTarget.value = ""; if (c) void add(c); }}>
        <option value="">{tr("Add a language…")}</option>
        {#each LANGUAGE_CODES.filter((c) => c !== main && !codes.includes(c)) as c (c)}<option value={c}>{languageLabel(c)}</option>{/each}
      </select>
    </label>
  </div>

  {#if error}<p class="error" role="alert">{error}</p>{/if}

  {#if code !== null}
    <div class="lang-tabs" role="group" aria-label={tr("Languages of the app")}>
      {#each codes as c (c)}
        {@const n = openTexts(view, c)}
        <button type="button" class="btn toggle" aria-pressed={c === code} onclick={() => show(c)}>
          <span lang={c}>{languageName(c)}</span>{#if n > 0}<span class="count">{tr("{1} left", n)}</span>{:else}<Icon name="check" size={13} /><span class="sr-only">{tr(", complete")}</span>{/if}
        </button>
      {/each}
    </div>
    <div class="lang-tools">
      <input type="search" placeholder={tr("Find a text")} aria-label={tr("Find a text")} bind:value={search} />
      <label><input type="checkbox" checked={onlyOpen} onchange={(e) => { onlyOpen = e.currentTarget.checked; keep = new Set(); }} />{tr("Only what is missing")}</label>
      <span class="spacer"></span>
      {#if removing}
        <button type="button" class="btn small danger" onclick={() => void remove()}>{tr("Remove all {1} translations", view.languages?.find((l) => l.code === code)?.texts.length ?? 0)}</button>
        <button type="button" class="btn small" onclick={() => (removing = false)}>{tr("Keep them")}</button>
      {:else}
        <button type="button" class="btn small" disabled={readOnly} onclick={() => (removing = true)}><Icon name="trash" size={13} /> {tr("Remove {1}", languageName(code))}</button>
      {/if}
    </div>
    <ul class="tr-list" bind:this={list} aria-label={tr("Texts and their translations")}>
      {#each shown as r (`${code} ${r.key}`)}{@render row(r)}{/each}
      {#if shown.length === 0}
        <li class="tr-none">{rows.texts.length === 0 ? tr("The app shows no text yet.") : onlyOpen && search.trim() === "" ? tr("Everything is translated.") : tr("No text fits.")}</li>
      {/if}
    </ul>
    <p class="muted lang-help">
      {left === 0 ? tr("Every text is translated.") : left === 1 ? tr("1 text is still shown in {1}.", languageLabel(main)) : tr("{1} texts are still shown in {2}.", left, languageLabel(main))}
      {tr("{1} and {2} are the values in a text. Put them where they belong in the translation.")}
      {#if !speaksBuiltin(code)}{tr("The app's own small texts, such as “Search files”, are not available in this language yet and stay English.")}{/if}
    </p>
    <details class="more-props" bind:open={othersOpen}>
      <summary>{tr("Words from a server or a file ({1})", rows.others.length)}</summary>
      <p class="muted lang-help">{tr("A word the app gets from somewhere else, such as RELEASED, is translated too when it is listed here. Clear a translation to take its line out.")}</p>
      <ul class="tr-list others" aria-label={tr("Words from elsewhere")}>
        {#each rows.others as r (`${code} ${r.key}`)}{@render row(r)}{/each}
      </ul>
      <form class="tr-add" onsubmit={addWord}>
        <input aria-label={tr("Word")} placeholder={tr("RELEASED")} bind:value={word} disabled={readOnly} spellcheck="false" autocomplete="off" />
        <input aria-label={tr("Its translation")} lang={code} dir="auto" bind:value={wordText} disabled={readOnly} spellcheck="false" autocomplete="off" />
        <button type="submit" class="btn small" disabled={readOnly || word.trim() === "" || wordText.trim() === ""}>{tr("Add")}</button>
      </form>
    </details>
  {:else}
    <div class="lang-empty">
      <p>{tr("Add a language to see every text of the app next to its translation.")}</p>
      <p class="muted"><Words text={"Operators switch with a **Language buttons** piece on a screen. A PC can also start in its own language, with `language = \"th\"` in its instancer.toml."} /></p>
    </div>
  {/if}
  <div class="actions"><button type="button" class="primary" onclick={onClose}>{tr("Done")}</button></div>
</Modal>
