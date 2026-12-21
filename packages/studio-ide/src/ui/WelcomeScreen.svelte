<script lang="ts">
  /** The start page when no document is open (A-33): new, open, examples, drafts, recent, guides. */
  import type { Guide } from "../model/guides.js";
  import type { StudioExample } from "./api.js";
  import { whenLabel, type Draft } from "./drafts.js";
  import Icon from "./Icon.svelte";
  import { shortFolder, type RecentFile } from "./prefs.js";

  interface Props {
    examples: readonly StudioExample[];
    /** Drafts left from earlier sessions. */
    drafts: readonly Draft[];
    recent: readonly RecentFile[];
    /** Whether the host can open a file by path (the desktop app); Recent needs it. */
    canOpenPath: boolean;
    guides: readonly Guide[];
    onNewProject: () => void;
    onNewApp: () => void;
    onOpen: () => void;
    onExample: (ex: StudioExample) => void;
    onDraft: (d: Draft) => void;
    onRecent: (r: RecentFile) => void;
    onForgetRecent: (path: string) => void;
    onGuide: (id: string) => void;
  }

  let { examples, drafts, recent, canOpenPath, guides, onNewProject, onNewApp, onOpen, onExample, onDraft, onRecent, onForgetRecent, onGuide }: Props =
    $props();
</script>

<main class="empty">
  <div class="welcome">
    <div class="welcome-head">
      <span class="brand-mark large" aria-hidden="true">G</span>
      <div>
        <h1>Welcome to Gembarq Studio</h1>
        <p class="muted">Design station screens, events and mock data.</p>
      </div>
    </div>
    <div class="welcome-cols">
      <section class="welcome-col" aria-labelledby="welcome-start">
        <h2 id="welcome-start" class="welcome-h">Start</h2>
        <div class="start-list">
          <button class="start-item featured" onclick={onNewProject}>
            <Icon name="folder" size={18} /><span><b>New project…</b><small>An app in its own folder, ready for Git</small></span>
          </button>
          <button class="start-item" onclick={onNewApp}>
            <Icon name="plus" size={18} /><span><b>New app</b><small>Blank and unsaved; Save asks where</small></span>
          </button>
          <button class="start-item" onclick={onOpen}>
            <Icon name="open" size={18} /><span><b>Open…</b><small>A <code>.gembarq</code> file (Ctrl+O)</small></span>
          </button>
        </div>
        {#if examples.length > 0}
          <h2 id="welcome-examples" class="welcome-h">Open an example</h2>
          <ul class="start-list" aria-labelledby="welcome-examples">
            {#each examples as ex (ex.id)}
              <li>
                <button class="start-item" onclick={() => onExample(ex)}>
                  <Icon name="station" size={18} /><span><b>{ex.title}</b><small>{ex.blurb}</small></span>
                </button>
              </li>
            {/each}
          </ul>
        {/if}
      </section>
      <section class="welcome-col" aria-labelledby="welcome-recent">
        {#if drafts.length > 0}
          <h2 id="welcome-drafts" class="welcome-h">Unsaved work</h2>
          <ul class="recent-list" aria-labelledby="welcome-drafts">
            {#each drafts as d (d.path + d.name)}
              <li>
                <button class="recent-item draft" title={d.path || "Never saved"} onclick={() => onDraft(d)}>
                  <b>{d.name}</b><small class="muted">Kept {whenLabel(d.at)}{d.path ? ` · ${shortFolder(d.path)}` : " · never saved"}</small>
                </button>
              </li>
            {/each}
          </ul>
        {/if}
        <h2 id="welcome-recent" class="welcome-h">Recent</h2>
        {#if canOpenPath && recent.length > 0}
          <ul class="recent-list">
            {#each recent as r (r.path)}
              <li>
                <button class="recent-item" title={r.path} onclick={() => onRecent(r)}>
                  <b>{r.name}</b><small class="muted">{shortFolder(r.path)}</small>
                </button>
                <button class="icon-btn small" aria-label="Remove {r.name} from Recent" title="Remove from Recent" onclick={() => onForgetRecent(r.path)}><Icon name="close" size={12} /></button>
              </li>
            {/each}
          </ul>
        {:else}
          <p class="muted recent-empty">{canOpenPath ? "Files you open show up here." : "Recent files need the desktop app."}</p>
        {/if}
        <h2 id="welcome-guides" class="welcome-h">Learn step by step</h2>
        <ul class="recent-list guide-list" aria-labelledby="welcome-guides">
          {#each guides as g (g.id)}
            <li>
              <button class="recent-item" onclick={() => onGuide(g.id)}>
                <b>{g.title}</b><small class="muted">{g.blurb}</small>
              </button>
            </li>
          {/each}
        </ul>
        <ul class="welcome-tips muted">
          <li><Icon name="layout" size={14} /> <b>Layout</b> — drag widgets onto the screen</li>
          <li><Icon name="events" size={14} /> <b>Events</b> — pick what happens and when</li>
          <li><Icon name="preview" size={14} /> <b>Preview</b> — run it against mock APIs</li>
        </ul>
      </section>
    </div>
  </div>
</main>
