<script lang="ts">
  /**
   * The start page when no document is open (A-33, A-53): one clear way to begin, ready-made
   * screens as pictures, then the author's own files, finished examples and guides.
   */
  import { tr } from "../i18n/index.js";
  import type { Guide } from "../model/guides.js";
  import { SCREEN_TEMPLATES, type ScreenTemplate } from "../model/templates.js";
  import type { StudioExample } from "./api.js";
  import { whenLabel, type Draft } from "./drafts.js";
  import Icon from "./Icon.svelte";
  import LanguageChoice from "./LanguageChoice.svelte";
  import { shortFolder, type RecentFile } from "./prefs.js";
  import ScreenPicture from "./ScreenPicture.svelte";

  interface Props {
    examples: readonly StudioExample[];
    /** Drafts left from earlier sessions. */
    drafts: readonly Draft[];
    recent: readonly RecentFile[];
    /** Whether the host can open a file by path (the desktop app); Recent needs it. */
    canOpenPath: boolean;
    guides: readonly Guide[];
    /** Opens a blank app with the first-app guide. */
    onFirstApp: () => void;
    /** Opens a new app on a ready-made screen. */
    onStarter: (t: ScreenTemplate) => void;
    onNewProject: () => void;
    onNewApp: () => void;
    onOpen: () => void;
    onExample: (ex: StudioExample) => void;
    onDraft: (d: Draft) => void;
    onRecent: (r: RecentFile) => void;
    onForgetRecent: (path: string) => void;
    onGuide: (id: string) => void;
  }

  let { examples, drafts, recent, canOpenPath, guides, onFirstApp, onStarter, onNewProject, onNewApp, onOpen, onExample, onDraft, onRecent, onForgetRecent, onGuide }: Props =
    $props();

  const files = $derived(canOpenPath ? recent : []);
</script>

<main class="empty">
  <div class="welcome">
    <header class="welcome-hero">
      <div class="hero-text">
        <h1>{tr("Make an app for your factory floor")}</h1>
        <p>{tr("Put buttons and text on a screen, say what they do, and try it right away. No coding needed.")}</p>
        <button class="btn primary hero-btn" onclick={onFirstApp}><Icon name="play" size={16} />{tr("Make your first app")}</button>
        <small>{tr("A guide shows you where to click.")}</small>
      </div>
      <span class="hero-pic"><ScreenPicture name="counter" /></span>
      <span class="hero-language"><Icon name="language" size={15} /><LanguageChoice /></span>
    </header>

    {#if drafts.length > 0 || files.length > 0}
      <section aria-labelledby="welcome-recent">
        <h2 id="welcome-recent" class="welcome-h">{files.length > 0 ? tr("Recent") : tr("Keep going")}</h2>
        {#if drafts.length > 0}
          <ul class="recent-list" aria-label={tr("Unsaved work")}>
            {#each drafts as d (d.path + d.name)}
              <li>
                <button class="recent-item draft" title={d.path || tr("Never saved")} onclick={() => onDraft(d)}>
                  <b>{d.name}</b><small class="muted">{tr("Not saved · kept {1}", whenLabel(d.at))}{d.path ? ` · ${shortFolder(d.path)}` : ""}</small>
                </button>
              </li>
            {/each}
          </ul>
        {/if}
        {#if files.length > 0}
          <ul class="recent-list" aria-label={tr("Recent files")}>
            {#each files as r (r.path)}
              <li>
                <button class="recent-item" title={r.path} onclick={() => onRecent(r)}>
                  <b>{r.name}</b><small class="muted">{shortFolder(r.path)}</small>
                </button>
                <button class="icon-btn small" aria-label={tr("Remove {1} from Recent", r.name)} title={tr("Remove from Recent")} onclick={() => onForgetRecent(r.path)}><Icon name="close" size={12} /></button>
              </li>
            {/each}
          </ul>
        {/if}
      </section>
    {/if}

    <section aria-labelledby="welcome-start">
      <div class="welcome-row">
        <h2 id="welcome-start" class="welcome-h">{tr("Start from a screen")}</h2>
        <span class="spacer"></span>
        <button class="btn" title={tr("An app in its own folder, with the files a team shares")} onclick={onNewProject}><Icon name="folder" size={15} />{tr("New project…")}</button>
        <button class="btn" title={tr("Open a .gembarq file (Ctrl+O)")} onclick={onOpen}><Icon name="open" size={15} />{tr("Open…")}</button>
      </div>
      <div class="pic-cards">
        {#each SCREEN_TEMPLATES as t (t.id)}
          <button class="pic-card" onclick={() => onStarter(t)}><ScreenPicture name={t.id} /><b>{t.title}</b><small>{t.blurb}</small></button>
        {/each}
        <button class="pic-card" onclick={onNewApp}><ScreenPicture name="blank" /><b>{tr("New app")}</b><small>{tr("Begin with an empty screen")}</small></button>
      </div>
    </section>

    <div class="welcome-cols">
      {#if examples.length > 0}
        <section>
          <h2 id="welcome-examples" class="welcome-h">{tr("Look at a finished app")}</h2>
          <ul class="start-list" aria-labelledby="welcome-examples">
            {#each examples as ex (ex.id)}
              <li>
                <button class="start-item" onclick={() => onExample(ex)}>
                  <Icon name="station" size={18} /><span><b>{ex.title}</b><small>{ex.blurb}</small></span>
                </button>
              </li>
            {/each}
          </ul>
        </section>
      {/if}
      <section>
        <h2 id="welcome-guides" class="welcome-h">{tr("Learn step by step")}</h2>
        <ul class="start-list" aria-labelledby="welcome-guides">
          {#each guides.filter((x) => !x.easy) as g (g.id)}
            <li>
              <button class="start-item" onclick={() => onGuide(g.id)}>
                <Icon name="guide" size={18} /><span><b>{g.title}</b><small>{g.blurb}</small></span>
              </button>
            </li>
          {/each}
        </ul>
      </section>
    </div>
  </div>
</main>
