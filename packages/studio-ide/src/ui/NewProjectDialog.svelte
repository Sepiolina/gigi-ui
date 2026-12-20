<script lang="ts">
  import { onMount } from "svelte";
  import { projectNameProblem, scaffoldProject } from "../model/project.js";

  interface Props {
    /** The host can write a project folder; otherwise only "without a folder" is offered. */
    canCreateFolder: boolean;
    /** Creates the folder (host dialog follows). Resolves to an error message, or `null`. */
    onCreate: (appName: string) => Promise<string | null>;
    /** Starts an unsaved app with this name instead. */
    onBlank: (appName: string) => void;
    onClose: () => void;
  }

  let { canCreateFolder, onCreate, onBlank, onClose }: Props = $props();
  const uid = $props.id();
  let name = $state("New App");
  let busy = $state(false);
  let error = $state<string | null>(null);
  let input = $state<HTMLInputElement | undefined>(undefined);
  let dialog = $state<HTMLElement | undefined>(undefined);

  const problem = $derived(projectNameProblem(name));
  const scaffold = $derived(scaffoldProject(name));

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
    error = await onCreate(name);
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

<div class="modal-backdrop" role="presentation" onclick={(e) => e.target === e.currentTarget && onClose()}>
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions -->
  <div class="modal new-project" role="dialog" tabindex="-1" aria-modal="true" aria-labelledby="{uid}-title" bind:this={dialog} onkeydown={onKeydown}>
    <h3 id="{uid}-title">New project</h3>
    <form onsubmit={create}>
      <label>
        App name
        <input bind:this={input} bind:value={name} aria-invalid={problem !== null} aria-describedby="{uid}-hint" maxlength="60" />
      </label>
      {#if problem}
        <p id="{uid}-hint" class="field-error" role="alert">{problem}</p>
      {:else if canCreateFolder}
        <div id="{uid}-hint" class="project-preview">
          <p class="muted">You pick where; Studio creates the folder <b class="mono">{scaffold.folder}/</b> with:</p>
          <ul class="file-list">
            {#each scaffold.files as f (f.name)}
              <li><span class="mono">{f.name}</span><span class="muted">{f.name === scaffold.main ? "the app" : f.name.endsWith(".mocks.json") ? "mock data for Preview" : f.name === "README.md" ? "how to build and commit" : f.name === ".gitignore" ? "keeps packages and keys out of Git" : "same line endings everywhere"}</span></li>
            {/each}
          </ul>
          <p class="muted small">Ready for Git: run <code>git init</code> in the folder (the README shows how).</p>
        </div>
      {:else}
        <p id="{uid}-hint" class="muted">This browser cannot create folders. The app opens unsaved; Save writes the file. Use the desktop app for a project folder.</p>
      {/if}
      {#if error}<p class="field-error" role="alert">{error}</p>{/if}
      <div class="actions">
        {#if canCreateFolder}
          <button type="button" class="link-btn" onclick={() => !problem && onBlank(name)} disabled={problem !== null}>Start without a folder</button>
          <span class="grow"></span>
        {/if}
        <button type="button" onclick={onClose}>Cancel</button>
        <button type="submit" class="primary" disabled={problem !== null || busy}>{canCreateFolder ? "Create folder…" : "Create app"}</button>
      </div>
    </form>
  </div>
</div>
