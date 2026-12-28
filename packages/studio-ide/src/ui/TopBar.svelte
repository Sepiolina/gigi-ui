<script lang="ts">
  /** The top bar (A-39): file and edit buttons, the Places tabs, view toggles, Help and Publish. */
  import { message, tr } from "../i18n/index.js";
  import type { Guide } from "../model/guides.js";
  import type { StudioExample } from "./api.js";
  import FileMenu from "./FileMenu.svelte";
  import { splitFileName } from "./files.js";
  import HelpMenu from "./HelpMenu.svelte";
  import Icon from "./Icon.svelte";
  import type { ViewMode } from "./layout.js";
  import type { RecentFile } from "./prefs.js";
  import PlayControls, { type PlayChoices } from "./PlayControls.svelte";
  import type { PlayState } from "./PreviewPane.svelte";
  import type { StudioSize } from "../host.js";
  import AppearanceMenu from "./AppearanceMenu.svelte";
  import type { Accent, Theme, ThemePref } from "./theme.js";

  type Pane = "layout" | "events" | "diagrams" | "preview";

  interface Props {
    hasDoc: boolean;
    fileName: string | undefined;
    filePath: string | undefined;
    /** Not saved to disk yet. */
    untitled: boolean;
    dirty: boolean;
    canFormat: boolean;
    /** Recent files other than the open one. */
    recent: readonly RecentFile[];
    canUndo: boolean;
    canRedo: boolean;
    undoTitle: string | null | undefined;
    redoTitle: string | null | undefined;
    pane: Pane;
    codeOnly: boolean;
    previewing: boolean;
    playState: PlayState;
    playChoices: PlayChoices;
    playScreen: string | null;
    canStayOnTop: boolean;
    onPlay: () => void;
    onPlayScreen: () => void;
    onPause: () => void;
    onStop: () => void;
    onPlayChoices: (c: PlayChoices) => void;
    viewMode: ViewMode;
    themePref: ThemePref;
    theme: Theme;
    accent: Accent;
    guides: readonly Guide[];
    examples: readonly StudioExample[];
    helpOpen?: boolean;
    onNewProject: () => void;
    onNewApp: () => void;
    onOpen: () => void;
    onOpenRecent: (r: RecentFile) => void;
    onSave: () => void;
    onSaveAs: () => void;
    onLanguages: () => void;
    onDocs?: (() => void) | undefined;
    onFormat: () => void;
    onUndo: () => void;
    onRedo: () => void;
    onPane: (pane: Pane) => void;
    onCode: () => void;
    onViewMode: (mode: ViewMode) => void;
    onTheme: (t: ThemePref) => void;
    onAccent: (a: Accent) => void;
    /** How large Studio is drawn (A-79). */
    onStudioSize?: ((percent?: number) => Promise<StudioSize>) | undefined;
    onGuide: (id: string) => void;
    onSigning: () => void;
    onShortcuts: () => void;
    onPattern: () => void;
    onLogFiles: () => void;
    /** Updates of Studio (A-77). */
    onUpdates?: (() => void) | undefined;
    /** A newer version of Studio, if one is out. */
    newer?: string | undefined;
    onExample: (ex: StudioExample) => void;
    onAbout: () => void;
    onPublish: () => void;
  }

  let {
    hasDoc,
    fileName,
    filePath,
    untitled,
    dirty,
    canFormat,
    recent,
    canUndo,
    canRedo,
    undoTitle,
    redoTitle,
    pane,
    codeOnly,
    previewing,
    playState,
    playChoices,
    playScreen,
    canStayOnTop,
    onPlay,
    onPlayScreen,
    onPause,
    onStop,
    onPlayChoices,
    viewMode,
    themePref,
    theme,
    accent,
    guides,
    examples,
    helpOpen = $bindable(false),
    onNewProject,
    onNewApp,
    onOpen,
    onOpenRecent,
    onSave,
    onSaveAs,
    onLanguages,
    onDocs,
    onFormat,
    onUndo,
    onRedo,
    onPane,
    onCode,
    onViewMode,
    onTheme,
    onAccent,
    onStudioSize,
    onGuide,
    onSigning,
    onShortcuts,
    onPattern,
    onLogFiles, onUpdates, newer,
    onExample,
    onAbout,
    onPublish,
  }: Props = $props();

  const PLACES: ReadonlyArray<readonly [Pane, string, "layout" | "events" | "diagram" | "preview", string]> = $derived([
    ["layout", tr("Layout"), "layout", tr("Arrange the screens")],
    ["events", tr("Events"), "events", tr("What happens when")],
    ["diagrams", tr("Diagrams"), "diagram", tr("See how the app flows: app map, swimlanes, flowcharts")],
    ["preview", tr("Preview"), "preview", tr("Run the app with mock data")],
  ]);
</script>

<header class="topbar">
  <div class="tb-group tb-start">
    <span class="brand" title={tr("Gembarq Studio")}>
      <span class="brand-mark" aria-hidden="true">G</span>
      {#if !hasDoc}<span class="brand-name">{tr("Gembarq Studio")}</span>{/if}
    </span>
    {#if hasDoc}
      {@const parts = splitFileName(fileName ?? "Untitled")}
      <span class="doc-title" title={filePath ?? fileName}>
        <span class="doc-name">{parts.stem}</span>{#if parts.ext}<span class="doc-ext">{parts.ext}</span>{/if}
        {#if untitled}<span class="tag not-saved" title={tr("Not saved to disk yet. Save asks where.")}>{tr("not saved")}</span>{/if}
        {#if dirty}<span class="dirty-dot" aria-label={tr("Unsaved changes")} role="img"></span>{/if}
      </span>
    {/if}
    <span class="tb-divider" aria-hidden="true"></span>
    <div class="btn-row" role="group" aria-label={tr("File")}>
      <FileMenu {hasDoc} {canFormat} {recent} {onNewProject} {onNewApp} {onOpen} {onOpenRecent} {onSave} {onSaveAs} {onLanguages} {onDocs} {onFormat} />
      <button class="icon-btn" data-tour="save" aria-label={tr("Save")} title={tr("Save (Ctrl+S)")} onclick={onSave} disabled={!hasDoc}><Icon name="save" /></button>
    </div>
    <span class="tb-divider" aria-hidden="true"></span>
    <div class="btn-row" role="group" aria-label={tr("Edit")}>
      <button class="icon-btn" aria-label={tr("Undo")} onclick={onUndo} disabled={!canUndo} title={undoTitle ? tr("Undo {1} (Ctrl+Z)", message(undoTitle)) : tr("Undo (Ctrl+Z)")}><Icon name="undo" /></button>
      <button class="icon-btn" aria-label={tr("Redo")} onclick={onRedo} disabled={!canRedo} title={redoTitle ? tr("Redo {1} (Ctrl+Y or Ctrl+Shift+Z)", message(redoTitle)) : tr("Redo (Ctrl+Y or Ctrl+Shift+Z)")}><Icon name="redo" /></button>
    </div>
  </div>

  {#if hasDoc}
    <div class="tb-group tb-center">
      <div class="nav-tabs" role="tablist" aria-label={tr("Places")}>
        {#each PLACES as [id, label, icon, tip] (id)}
          <button role="tab" aria-label={label} aria-selected={pane === id && !codeOnly} class:active={pane === id && !codeOnly} title={tip} data-tour="tab-{id}" onclick={() => onPane(id)}
            ><Icon name={icon} size={15} /><span class="tab-label">{label}</span></button
          >
        {/each}
        <button role="tab" aria-label={tr("Code")} aria-selected={codeOnly} class:active={codeOnly} title={tr("The whole file as text")} onclick={onCode}><Icon name="code" size={15} /><span class="tab-label">{tr("Code")}</span></button>
      </div>
    </div>
  {/if}

  <div class="tb-group tb-end">
    {#if hasDoc}
      <PlayControls doing={playState} choices={playChoices} screen={playScreen} {canStayOnTop} {onPlay} {onPlayScreen} {onPause} {onStop} onChoices={onPlayChoices} />
    {/if}
    {#if hasDoc && !codeOnly && !previewing}
      <button
        class="btn toggle code-below"
        aria-label={tr("Code below")}
        aria-pressed={viewMode === "split"}
        title={viewMode === "split" ? tr("Hide the code under the editor") : tr("Show the code under the editor, kept in step with it")}
        onclick={() => onViewMode(viewMode === "split" ? "design" : "split")}><Icon name="code" size={15} /><span class="btn-label">{tr("Code below")}</span></button
      >
    {/if}
    <HelpMenu {guides} {examples} bind:open={helpOpen} {onGuide} {onSigning} {onShortcuts} {onPattern} {onLogFiles} {onUpdates} {newer} {onExample} {onAbout} />
    <AppearanceMenu {themePref} {theme} {accent} {onTheme} {onAccent} onSize={onStudioSize} />
    {#if hasDoc}
      <button class="btn primary publish-btn" aria-label={tr("Publish…")} onclick={onPublish} title={tr("Build, sign and publish a package")}><Icon name="publish" size={15} /><span class="btn-label">{tr("Publish…")}</span></button>
    {/if}
  </div>
</header>
