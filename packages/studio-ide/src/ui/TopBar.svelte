<script lang="ts">
  /** The top bar (A-39): file and edit buttons, the Places tabs, view toggles, Help and Publish. */
  import type { Guide } from "../model/guides.js";
  import type { StudioExample } from "./api.js";
  import FileMenu from "./FileMenu.svelte";
  import { splitFileName } from "./files.js";
  import HelpMenu from "./HelpMenu.svelte";
  import Icon from "./Icon.svelte";
  import type { ViewMode } from "./layout.js";
  import type { RecentFile } from "./prefs.js";
  import type { Density } from "./prefs.js";
  import type { Theme, ThemePref } from "./theme.js";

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
    viewMode: ViewMode;
    density: Density;
    themePref: ThemePref;
    theme: Theme;
    themeLabel: string;
    guides: readonly Guide[];
    examples: readonly StudioExample[];
    helpOpen?: boolean;
    onNewProject: () => void;
    onNewApp: () => void;
    onOpen: () => void;
    onOpenRecent: (r: RecentFile) => void;
    onSave: () => void;
    onSaveAs: () => void;
    onDocs?: (() => void) | undefined;
    onFormat: () => void;
    onUndo: () => void;
    onRedo: () => void;
    onPane: (pane: Pane) => void;
    onCode: () => void;
    onViewMode: (mode: ViewMode) => void;
    onDensity: () => void;
    onTheme: () => void;
    onGuide: (id: string) => void;
    onSigning: () => void;
    onShortcuts: () => void;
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
    viewMode,
    density,
    themePref,
    theme,
    themeLabel,
    guides,
    examples,
    helpOpen = $bindable(false),
    onNewProject,
    onNewApp,
    onOpen,
    onOpenRecent,
    onSave,
    onSaveAs,
    onDocs,
    onFormat,
    onUndo,
    onRedo,
    onPane,
    onCode,
    onViewMode,
    onDensity,
    onTheme,
    onGuide,
    onSigning,
    onShortcuts,
    onExample,
    onAbout,
    onPublish,
  }: Props = $props();

  const PLACES: ReadonlyArray<readonly [Pane, string, "layout" | "events" | "diagram" | "preview", string]> = [
    ["layout", "Layout", "layout", "Arrange the screens"],
    ["events", "Events", "events", "What happens when"],
    ["diagrams", "Diagrams", "diagram", "See how the app flows: app map, swimlanes, flowcharts"],
    ["preview", "Preview", "preview", "Run the app with mock data"],
  ];
</script>

<header class="topbar">
  <div class="tb-group tb-start">
    <span class="brand" title="Gembarq Studio">
      <span class="brand-mark" aria-hidden="true">G</span>
      <span class="brand-name">Gembarq Studio</span>
    </span>
    {#if hasDoc}
      {@const parts = splitFileName(fileName ?? "Untitled")}
      <span class="doc-title" title={filePath ?? fileName}>
        <span class="doc-name">{parts.stem}</span>{#if parts.ext}<span class="doc-ext">{parts.ext}</span>{/if}
        {#if untitled}<span class="tag not-saved" title="Not saved to disk yet. Save asks where.">not saved</span>{/if}
        {#if dirty}<span class="dirty-dot" aria-label="Unsaved changes" role="img"></span>{/if}
      </span>
    {/if}
    <span class="tb-divider" aria-hidden="true"></span>
    <div class="btn-row" role="group" aria-label="File">
      <FileMenu {hasDoc} {canFormat} {recent} {onNewProject} {onNewApp} {onOpen} {onOpenRecent} {onSave} {onSaveAs} {onDocs} {onFormat} />
      <button class="icon-btn" aria-label="Save" title="Save (Ctrl+S)" onclick={onSave} disabled={!hasDoc}><Icon name="save" /></button>
    </div>
    <span class="tb-divider" aria-hidden="true"></span>
    <div class="btn-row" role="group" aria-label="Edit">
      <button class="icon-btn" aria-label="Undo" onclick={onUndo} disabled={!canUndo} title={undoTitle ? `Undo ${undoTitle} (Ctrl+Z)` : "Undo (Ctrl+Z)"}><Icon name="undo" /></button>
      <button class="icon-btn" aria-label="Redo" onclick={onRedo} disabled={!canRedo} title={redoTitle ? `Redo ${redoTitle} (Ctrl+Y or Ctrl+Shift+Z)` : "Redo (Ctrl+Y or Ctrl+Shift+Z)"}><Icon name="redo" /></button>
    </div>
  </div>

  {#if hasDoc}
    <div class="tb-group tb-center">
      <div class="nav-tabs" role="tablist" aria-label="Places">
        {#each PLACES as [id, label, icon, tip] (id)}
          <button role="tab" aria-label={label} aria-selected={pane === id && !codeOnly} class:active={pane === id && !codeOnly} title={tip} onclick={() => onPane(id)}
            ><Icon name={icon} size={15} /><span class="tab-label">{label}</span></button
          >
        {/each}
        <button role="tab" aria-label="Code" aria-selected={codeOnly} class:active={codeOnly} title="The whole file as text" onclick={onCode}><Icon name="code" size={15} /><span class="tab-label">Code</span></button>
      </div>
    </div>
  {/if}

  <div class="tb-group tb-end">
    {#if hasDoc && !codeOnly && !previewing}
      <button
        class="btn toggle code-below"
        aria-label="Code below"
        aria-pressed={viewMode === "split"}
        title={viewMode === "split" ? "Hide the code under the editor" : "Show the code under the editor, kept in step with it"}
        onclick={() => onViewMode(viewMode === "split" ? "design" : "split")}><Icon name="code" size={15} /><span class="btn-label">Code below</span></button
      >
    {/if}
    <button
      class="icon-btn"
      aria-label="Compact layout"
      aria-pressed={density === "compact"}
      class:on={density === "compact"}
      title={density === "compact" ? "Compact layout is on (smaller controls). Click for the roomy layout." : "Compact layout: smaller controls for small monitors"}
      onclick={onDensity}><Icon name="collapse" /></button
    >
    <HelpMenu {guides} {examples} bind:open={helpOpen} {onGuide} {onSigning} {onShortcuts} {onExample} {onAbout} />
    <button class="icon-btn" aria-label={themeLabel} title="{themeLabel}. Click to switch." onclick={onTheme}>
      <Icon name={themePref === "system" ? "half-moon" : theme === "dark" ? "moon" : "sun"} />
    </button>
    {#if hasDoc}
      <button class="btn primary publish-btn" aria-label="Publish…" onclick={onPublish} title="Build, sign and publish a package"><Icon name="publish" size={15} /><span class="btn-label">Publish…</span></button>
    {/if}
  </div>
</header>
