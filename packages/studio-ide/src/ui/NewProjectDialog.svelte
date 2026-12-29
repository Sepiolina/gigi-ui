<script lang="ts">
  import { tr } from "../i18n/index.js";
  import Words from "./Words.svelte";
  import { leave } from "./motion.js";
  import { dialog as dialogBox } from "./overlays.js";
  import { onMount } from "svelte";
  import { projectFileAbout, projectNameProblem, scaffoldProject } from "../model/project.js";

  interface Props {
    /** The host can write a project folder; otherwise only "without a folder" is offered. */
    canCreateFolder: boolean;
    /** Creates the folder, with the guide for AI assistants if `aiGuide` (host dialog follows). Resolves to an error message, or `null`. */
    onCreate: (appName: string, aiGuide: boolean) => Promise<string | null>;
    /** Starts an unsaved app with this name instead. */
    onBlank: (appName: string) => void;
    onClose: () => void;
  }

  let { canCreateFolder, onCreate, onBlank, onClose }: Props = $props();
  const uid = $props.id();
  let name = $state("New App");
  /** Off each time (A-51): the files are only for authors who use an AI coding assistant. */
  let aiGuide = $state(false);
  let busy = $state(false);
  let error = $state<string | null>(null);
  let input = $state<HTMLInputElement | undefined>(undefined);
  let dialog = $state<HTMLElement | undefined>(undefined);

  const problem = $derived(projectNameProblem(name));
  const scaffold = $derived(scaffoldProject(name, { aiGuide }));

  onMount(() => {
    input?.focus();
    input?.select();
  });

  async function create(e?: SubmitEvent): Promise<void> {
    e?.preventDefault();
    if (problem || busy) return;
    if (!canCreateFolder) {
      onBlank(name);
      return;
    }
    busy = true;
    error = await onCreate(name, aiGuide);
    busy = false;
  }

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === "Escape") {
      e.preventDefault();
      onClose();
    } else if (e.key === "Tab" && dialog) {
      const items = [...dialog.querySelectorAll<HTMLElement>("input, button:not([disabled])")];
      const i = items.indexOf(document.activeElement as HTMLElement);
      const next = e.shiftKey ? (i <= 0 ? items.length - 1 : i - 1) : (i + 1) % items.length;
      e.preventDefault();
      items[next]?.focus();
    }
  }
</script>

<div class="modal-backdrop" role="presentation" out:leave|global onclick={(e) => e.target === e.currentTarget && onClose()}>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div class="modal new-project" role="dialog" tabindex="-1" aria-modal="true" aria-labelledby="{uid}-title" use:dialogBox={{ onClose: onClose }} bind:this={dialog} onkeydown={onKeydown}>
    <h3 id="{uid}-title">{tr("New project")}</h3>
    <form onsubmit={create}>
      <label>
        {tr("App name")}
        <input bind:this={input} bind:value={name} aria-invalid={problem !== null} aria-describedby="{uid}-hint" maxlength="60" />
      </label>
      {#if problem}
        <p id="{uid}-hint" class="field-error" role="alert">{problem}</p>
      {:else if canCreateFolder}
        <div id="{uid}-hint" class="project-preview">
          <p class="muted">{tr("You pick where; Studio creates the folder")} <b class="mono">{scaffold.folder}/</b> {tr("with:")}</p>
          <ul class="file-list">
            {#each scaffold.files as f (f.name)}
              <li><span class="mono">{f.name}</span><span class="muted">{projectFileAbout(f.name, scaffold.main)}</span></li>
            {/each}
          </ul>
          <label class="project-option"><input type="checkbox" bind:checked={aiGuide} /> {tr("Add files for AI coding assistants")}</label>
          <p class="muted small"><Words text="Ready for Git: run `git init` in the folder (the README shows how)." /></p>
        </div>
      {:else}
        <p id="{uid}-hint" class="muted">{tr("This browser cannot create folders. The app opens unsaved; Save writes the file. Use the desktop app for a project folder.")}</p>
      {/if}
      {#if error}<p class="field-error" role="alert">{error}</p>{/if}
      <div class="actions">
        {#if canCreateFolder}
          <button type="button" class="link-btn" onclick={() => !problem && onBlank(name)} disabled={problem !== null}>{tr("Start without a folder")}</button>
          <span class="grow"></span>
        {/if}
        <button type="button" onclick={onClose}>{tr("Cancel")}</button>
        <button type="submit" class="primary" disabled={problem !== null || busy} aria-busy={busy || undefined}>{busy ? tr("Creating…") : canCreateFolder ? tr("Create folder…") : tr("Create app")}</button>
      </div>
    </form>
  </div>
</div>
