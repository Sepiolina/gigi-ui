<script lang="ts">
  /** Made-up files with their text: those in a folder, or to pick in a dialog (A-73). */
  import { tr } from "../i18n/index.js";
  import { freeName } from "../model/made-up-server.js";
  import Icon from "./Icon.svelte";
  import { fold } from "./motion.js";

  interface Props {
    label: string;
    files: Readonly<Record<string, string>>;
    /** Name and text of one more file. */
    fresh: () => { readonly name: string; readonly text: string };
    onFiles: (files: Readonly<Record<string, string>>, typing?: boolean) => void;
  }

  let { label, files, fresh, onFiles }: Props = $props();
  let open = $state<string | null>(null);
  let taken = $state(false);
  const names = $derived(Object.keys(files));

  function add(): void {
    const { name, text } = fresh();
    const at = name.lastIndexOf(".");
    const [stem, ending] = at > 0 ? [name.slice(0, at), name.slice(at)] : [name, ""];
    const free = `${freeName(names.filter((n) => n.endsWith(ending)).map((n) => n.slice(0, n.length - ending.length)), stem)}${ending}`;
    onFiles({ ...files, [free]: text });
    open = free;
  }

  function rename(from: string, to: string): void {
    const name = to.trim();
    taken = name !== from && names.includes(name);
    if (name === "" || name === from || taken) return;
    onFiles(Object.fromEntries(Object.entries(files).map(([k, v]) => [k === from ? name : k, v])));
    open = name;
  }

  function pick(name: string): void {
    open = open === name ? null : name;
    taken = false;
  }
</script>

{#if names.length > 0}
  <ul class="made-files" aria-label={label}>
    {#each names as name (name)}
      <li class:open={open === name}>
        <div class="made-file">
          <button type="button" class="request-head" aria-expanded={open === name} onclick={() => pick(name)}><Icon name="chevron-right" size={13} /><span class="made-name">{name}</span></button>
          <button type="button" class="icon-btn small" aria-label={tr("Delete {1}", name)} title={tr("Delete {1}", name)} onclick={() => onFiles(Object.fromEntries(Object.entries(files).filter(([k]) => k !== name)))}><Icon name="close" size={13} /></button>
        </div>
        {#if open === name}
          <div class="made-text" transition:fold>
            <label>{tr("Name")} <input value={name} spellcheck="false" aria-invalid={taken} onchange={(e) => { rename(name, e.currentTarget.value); if (taken) e.currentTarget.value = name; }} /></label>
            {#if taken}<p class="error" role="alert">{tr("There is already a file with this name.")}</p>{/if}
            <textarea aria-label={tr("Text of {1}", name)} rows={Math.min(12, Math.max(4, files[name]!.split("\n").length))} spellcheck="false" value={files[name]} oninput={(e) => onFiles({ ...files, [name]: e.currentTarget.value }, true)}></textarea>
          </div>
        {/if}
      </li>
    {/each}
  </ul>
{:else}
  <p class="muted">{tr("No files.")}</p>
{/if}
<div class="rows-foot"><button type="button" class="btn small" onclick={add}><Icon name="plus" size={13} />{tr("Add a file")}</button></div>
