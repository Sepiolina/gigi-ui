<script lang="ts">
  import { tr } from "../i18n/index.js";
  import Words from "./Words.svelte";
  import type {
    BehaviorSpec,
    EventView,
    EditCommand,
    NodeRef,
    Scope,
    StateFieldSpec,
    ViewModel,
  } from "@gembarq/ir-types/edit";
  import {
    behaviorKinds,
    behaviorPropRows,
    isIdentifier,
    keepPlaces,
    type PropPlaces,
    splitPropRows,
    type PropRow,
    widgetPropRows,
    writableByOptions,
    fieldTypeChoices,
  } from "../model/inspector.js";
  import { addLabel, type AddTarget, type Selection } from "../model/outline.js";
  import { policyWords, widgetInfo } from "../model/catalog.js";
  import { suggestIn } from "../model/complete.js";
  import { triggerLook } from "../model/look.js";
  import type { ConnectTarget } from "./connect-target.js";
  import ConnectionPanel, { type ConnectionTool } from "./ConnectionPanel.svelte";
  import FieldEditor from "./FieldEditor.svelte";
  import HelpTip from "./HelpTip.svelte";
  import LookIcon from "./LookIcon.svelte";
  import PropEditor from "./PropEditor.svelte";
  import type { PropChange } from "../model/set-props.js";
  import { VIEWER_SETUP_PROPS } from "../model/viewer-setup.js";
  import { behaviorType, behaviorsOf, exampleName, folderName, folderSetup, keepsFiles, savesIn } from "../model/folders.js";
  import { HEIGHT_PROPS, TALL_PIECES } from "../model/size-setup.js";
  import { languageName } from "@gembarq/runtime-core";
  import { mainLanguage } from "../model/languages.js";
  import { setThemeCommand, themeOf } from "../model/looks.js";
  import Icon from "./Icon.svelte";
  import Snippet from "./Snippet.svelte";
  import OwnLook from "./OwnLook.svelte";
  import { isStyleProp, usedColors } from "../model/own-look.js";
  import SizeSetup from "./SizeSetup.svelte";
  import ThemeGrid from "./ThemeGrid.svelte";

  interface Props {
    view: ViewModel;
    /** The text `view` was read from, for suggestions (A-47). */
    text?: string;
    /** Selected node, or `null` for the app-level panel. */
    selection: Selection | null;
    /** Visual editing is off while the text has syntax errors (RFC-001 §8.4, D-03). */
    readOnly: boolean;
    /** Sends a command; resolves to an error message or `null`. */
    run: (cmd: EditCommand) => Promise<string | null>;
    /** Changes several settings of a piece as one step to undo. */
    setProps?: ((node: NodeRef, changes: readonly PropChange[], title: string) => Promise<string | null>) | undefined;
    /** Opens the helper on an event (A-36); absent when no model server can be reached. */
    onAskHelper?: ((ev: EventView, scope: string) => void) | undefined;
    /** A form opened from an outline heading's + button or the buttons here (A-39). */
    adding?: AddTarget | null;
    /** Shows an add form. */
    onAdd?: (target: AddTarget) => void;
    /** Leaves the add form. */
    onCancelAdd?: () => void;
    /** Opens the forms for a server connection and its requests (A-49). */
    onConnect?: ((t: ConnectTarget) => void) | undefined;
    /** Opens the test server tools (A-52). */
    onTool?: ((t: ConnectionTool) => void) | undefined;
    /** Opens the translations of the app (A-68). */
    onLanguages?: (() => void) | undefined;
    canTest?: boolean;
    onSelect?: ((path: string) => void) | undefined;
  }

  let { view, text = "", selection, readOnly, run, setProps, onAskHelper, adding = null, onAdd, onCancelAdd, onConnect, onTool, onLanguages, canTest = false, onSelect }: Props = $props();

  let newBehaviorKind = $state("");
  let newBehaviorName = $state("");
  let behaviorError = $state<string | null>(null);
  let renameDraft = $state("");
  let renameError = $state<string | null>(null);

  const setProp = (node: NodeRef) => (prop: string, exprSrc: string | null) =>
    run({ kind: "set_prop", node, prop, exprSrc });

  /** Suggestions for a setting, as if typed in the file: `open` is what stands before its name. */
  const suggestProp = (from: number, open: string, sep = ": ") => (name: string, draft: string, at: number) =>
    suggestIn(view, { before: `${text.slice(0, from)}${open}${name}${sep}` }, draft, at);

  /** The behaviors a setting such as `folder: logs` can name (A-60). */
  function namedParts(row: PropRow, station: string): { label: string; src: string }[] | undefined {
    const kind = behaviorType(row.ty);
    if (!kind) return undefined;
    return behaviorsOf(view, view.stations.find((s) => s.name === station) ?? null, kind).map((b) => ({ label: b.name, src: b.name }));
  }

  const colors = $derived(usedColors(view));

  /** Where the settings of the picked piece stood, so none changes place while it is edited (A-63). */
  let places: { readonly of: string; readonly at: PropPlaces } | null = null;

  function steady(node: NodeRef, split: { main: PropRow[]; more: PropRow[] }): { main: PropRow[]; more: PropRow[] } {
    const kept = places?.of === node.path ? keepPlaces(split, places.at) : split;
    places = { of: node.path, at: { main: kept.main.map((r) => r.name), more: kept.more.map((r) => r.name) } };
    return kept;
  }

  const upsertField = (scope: Scope) => (field: StateFieldSpec) =>
    run({ kind: "upsert_state_field", scope, field });

  const renameTarget = $derived.by((): { node: NodeRef; name: string } | null => {
    if (!selection) return null;
    switch (selection.kind) {
      case "widget":
        return selection.widget.id ? { node: selection.widget.node, name: selection.widget.id } : null;
      case "behavior":
        return { node: selection.behavior.node, name: selection.behavior.name };
      case "field":
        return { node: selection.field.node, name: selection.field.name };
      case "station":
        return { node: selection.station.node, name: selection.station.name };
      case "decl":
        return { node: selection.node, name: selection.name };
      default:
        return null;
    }
  });

  /** The server a selected connection or request belongs to (A-49). */
  const connection = $derived.by(() => {
    if (selection?.kind !== "decl" || (selection.what !== "api" && selection.what !== "request")) return null;
    const path = selection.node.path;
    const api = view.apis.find((a) => a.node.path === path || a.endpoints.some((e) => e.node.path === path));
    return api ? { api, endpoint: api.endpoints.find((e) => e.node.path === path) } : null;
  });

  $effect.pre(() => {
    renameDraft = renameTarget?.name ?? "";
    renameError = null;
  });

  /** What the Description field describes (A-35): written as `///` lines above it. */
  /** What the description box is about; `what` is in the words of its placeholder. */
  const docTarget = $derived.by((): { node: NodeRef; doc: string; what: string } | null => {
    const sel = selection;
    if (!sel || sel.kind === "app") return view.app ? { node: view.app.node, doc: view.app.doc ?? "", what: tr("app") } : null;
    switch (sel.kind) {
      case "behavior":
        return { node: sel.behavior.node, doc: sel.behavior.doc ?? "", what: tr("behavior") };
      case "field":
        return { node: sel.field.node, doc: sel.field.doc ?? "", what: tr("field") };
      case "station":
        return { node: sel.station.node, doc: sel.station.doc ?? "", what: tr("screen") };
      case "event":
        return { node: sel.event.node, doc: sel.event.doc ?? "", what: tr("event") };
      case "decl": {
        const d = sel.what === "request" ? view.apis.flatMap((a) => a.endpoints).find((x) => x.node.path === sel.node.path) : sel.what === "api" ? view.apis.find((a) => a.name === sel.name) : sel.what === "enum" ? view.enums.find((x) => x.name === sel.name) : view.types.find((x) => x.name === sel.name);
        return { node: sel.node, doc: d?.doc ?? "", what: sel.what === "api" ? tr("server") : sel.what === "request" ? tr("request") : sel.what === "enum" ? tr("enum") : tr("type") };
      }
      default:
        return null;
    }
  });
  let docDraft = $state("");
  let docError = $state<string | null>(null);
  $effect.pre(() => {
    docDraft = docTarget?.doc ?? "";
    docError = null;
  });

  async function saveDoc(): Promise<void> {
    if (!docTarget || docDraft.trim() === docTarget.doc.trim()) return;
    docError = await run({ kind: "set_doc", node: docTarget.node, text: docDraft });
  }

  function docKey(e: KeyboardEvent): void {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void saveDoc();
    } else if (e.key === "Escape" && docTarget) {
      docDraft = docTarget.doc;
    }
  }

  async function rename(e: SubmitEvent): Promise<void> {
    e.preventDefault();
    if (!renameTarget || renameDraft === renameTarget.name) return;
    if (!isIdentifier(renameDraft)) {
      renameError = tr("\"{1}\" is not a valid name", renameDraft);
      return;
    }
    renameError = await run({ kind: "rename_symbol", symbol: { node: renameTarget.node }, newName: renameDraft });
  }

  async function addBehavior(e: SubmitEvent, scope: Scope): Promise<void> {
    e.preventDefault();
    if (!newBehaviorKind) {
      behaviorError = tr("Choose a behavior");
      return;
    }
    if (!isIdentifier(newBehaviorName)) {
      behaviorError = tr("\"{1}\" is not a valid name", newBehaviorName);
      return;
    }
    const behavior: BehaviorSpec = { kind: newBehaviorKind, name: newBehaviorName, props: [] };
    behaviorError = await run({ kind: "upsert_behavior", scope, behavior });
    if (!behaviorError) newBehaviorName = "";
  }

  async function setPolicy(event: NodeRef, kind: string): Promise<void> {
    await run({ kind: "set_policy", event, policy: { kind: kind as "drop_if_busy" | "cancel_previous" | "queue", args: [] } });
  }
</script>

{#snippet addButtons(targets: AddTarget[])}
  {#if onAdd}
    <div class="add-buttons">
      {#each targets as t (t.what + t.scope)}
        <button class="btn small" disabled={readOnly} onclick={() => onAdd(t)}><Icon name="plus" size={12} /> {addLabel(t, true)}</button>
      {/each}
    </div>
  {/if}
{/snippet}

{#snippet addBehaviorForm(scope: Scope, kinds: string[])}
  <form class="add-behavior" onsubmit={(e) => addBehavior(e, scope)}>
    <select aria-label={tr("Behavior kind")} value={newBehaviorKind} onchange={(e) => (newBehaviorKind = e.currentTarget.value)} disabled={readOnly}>
      <option value="">{tr("Kind…")}</option>
      {#each kinds as k (k)}<option value={k}>{k}</option>{/each}
    </select>
    <input aria-label={tr("Behavior name")} placeholder={tr("name")} bind:value={newBehaviorName} disabled={readOnly} spellcheck="false" />
    <button type="submit" disabled={readOnly}>{tr("Add")}</button>
    {#if behaviorError}<p class="error" role="alert">{behaviorError}</p>{/if}
  </form>
{/snippet}

<aside class="inspector" aria-label={tr("Inspector")}>
  {#if readOnly}
    <p class="readonly-note"><Icon name="warning" size={14} /> <span>{tr("Read-only: the text has errors.")}</span></p>
  {/if}

  {#if adding}
    {@const station = adding.scope === "global" || adding.scope === "app" ? null : adding.scope}
    <div class="insp-head">
      <span class="insp-icon" aria-hidden="true"><Icon name={adding.what === "field" ? "field" : "behavior"} /></span>
      <div class="insp-title">
        <h3>{adding.what === "field" ? (station ? tr("New value") : tr("New app value")) : (station ? tr("New device or timer") : tr("New app device or timer"))}</h3>
        <p class="where">{station ? tr("In {1}", station) : adding.what === "field" ? tr("Shared by all screens") : tr("Runs for the whole app")}</p>
      </div>
    </div>
    {#if adding.what === "field"}
      <FieldEditor
        field={null}
        writableOptions={station ? null : writableByOptions(view)}
        typeChoices={fieldTypeChoices(view)}
        {readOnly}
        onSave={upsertField(station ? { station } : "global")}
      />
    {:else}
      {@render addBehaviorForm(station ? { station } : "app", behaviorKinds(station ? "station" : "app"))}
    {/if}
    {#if onCancelAdd}<button class="btn small cancel-add" onclick={onCancelAdd}>{tr("Cancel")}</button>{/if}
  {:else if selection === null || selection.kind === "app"}
    <div class="insp-head">
      <span class="insp-icon" aria-hidden="true"><Icon name="app" /></span>
      <div class="insp-title"><h3>{tr("App")}</h3><p class="where">{selection ? tr("The whole app") : tr("Nothing selected — showing the app")}</p></div>
    </div>
    {#if !selection}<p class="hint empty-hint">{tr("Pick a widget on the canvas or a row in the outline to edit it here.")}</p>{/if}
    {#if view.app}
      <dl class="facts">
        <dt>{tr("Name")}</dt><dd>{view.app.nameSrc}</dd>
        <dt>{tr("Version")}</dt><dd>{view.app.versionSrc}</dd>
        {#if view.app.start}<dt>{tr("Start")}</dt><dd>{view.app.start}</dd>{/if}
      </dl>
      {@const app = view.app}
      <details class="more-props look-fold">
        <summary>{tr("Look: {1}", tr(themeOf(app.theme).label))}</summary>
        <ThemeGrid current={themeOf(app.theme).id} disabled={readOnly} onPick={(id) => void run(setThemeCommand(app, id))} />
        <OwnLook {view} disabled={readOnly} onSet={(cmd) => void run(cmd)} />
      </details>
      {#if onLanguages}
        <button class="btn lang-open" onclick={onLanguages}><Icon name="language" size={14} /><span>{tr("Languages: {1}", [mainLanguage(view), ...(view.languages ?? []).map((l) => l.code)].map(languageName).join(", "))}</span></button>
      {/if}
    {/if}
    {@render addButtons([{ what: "field", scope: "global" }, { what: "behavior", scope: "app" }, { what: "server", scope: "app" }])}
  {:else if selection.kind === "widget"}
    {@const w = selection.widget}
    {@const info = widgetInfo(w.kind)}
    {@const split = steady(w.node, splitPropRows(widgetPropRows(w), info.mainProps ?? [], [...(TALL_PIECES.has(w.kind) ? HEIGHT_PROPS : []), ...(w.kind === "PdfView" ? VIEWER_SETUP_PROPS : [])]))}
    <div class="insp-head">
      <span class="insp-icon glyph" aria-hidden="true">{info.icon}</span>
      <div class="insp-title">
        <h3>{widgetInfo(w.kind).label}{#if w.id}{" "}<span class="id">#{w.id}</span>{/if}</h3>
        <p class="where">{tr("{1} in {2}", info.label, selection.station)}</p>
      </div>
    </div>
    {#if info.blurb}<p class="hint">{info.blurb}</p>{/if}
    <h4>{tr("Properties")}</h4>
    <section class="props">
      {#each split.main as row (row.name)}
        <PropEditor {row} {colors} {readOnly} kind={w.kind} choices={namedParts(row, selection.station)} onCommit={setProp(w.node)} suggest={suggestProp(w.span.from, `${w.kind}${w.id ? `#${w.id}` : ""}(`)} />
      {/each}
    </section>
    {#if TALL_PIECES.has(w.kind) && setProps}
      <h4>{w.kind === "PdfView" ? tr("Size and view") : tr("Size")}</h4>
      <SizeSetup widget={w} disabled={readOnly} onChange={(changes) => void setProps(w.node, changes, tr("Change the size"))} />
    {/if}
    {#each [{ name: "style", rows: split.more.filter((r) => isStyleProp(r.name)) }, { name: "more", rows: split.more.filter((r) => !isStyleProp(r.name)) }] as fold (fold.name)}
      {#if fold.rows.length}
        <details class="more-props">
          <summary>{fold.name === "style" ? tr("Style ({1})", fold.rows.length) : tr("More settings ({1})", fold.rows.length)}</summary>
          <section class="props">
            {#each fold.rows as row (row.name)}
              <PropEditor {row} {colors} {readOnly} kind={w.kind} choices={namedParts(row, selection.station)} onCommit={setProp(w.node)} suggest={suggestProp(w.span.from, `${w.kind}${w.id ? `#${w.id}` : ""}(`)} />
            {/each}
          </section>
        </details>
      {/if}
    {/each}
  {:else if selection.kind === "behavior"}
    {@const b = selection.behavior}
    <div class="insp-head">
      <span class="insp-icon" aria-hidden="true"><Icon name="behavior" /></span>
      <div class="insp-title">
        <h3>{b.kind} <span class="id">{b.name}</span></h3>
        <p class="where">{selection.scope === "app" ? tr("app behavior") : tr("in {1}", selection.scope)}</p>
      </div>
    </div>
    <h4>{tr("Properties")}</h4>
    <section class="props">
      {#each steady(b.node, { main: behaviorPropRows(b), more: [] }).main as row (row.name)}
        <PropEditor {row} {readOnly} kind={b.kind} onCommit={setProp(b.node)} suggest={suggestProp(b.span.from, `${b.kind} ${b.name} { `)} />
      {/each}
    </section>
    {#if b.kind === "Folder" && folderName(b)}
      {#if exampleName(b)}<p class="hint folder-example">{tr("Files get names such as")} <code>{exampleName(b)}</code></p>{/if}
      <h4>{tr("On each PC")}</h4>
      <p class="hint"><Words text="Say where this folder is in `instancer.toml`. Add `choose = false` where operators must not point at another one." /></p>
      <Snippet text={folderSetup(folderName(b), savesIn(text, b))} />
      {#if keepsFiles(b)}<p class="hint"><Words text="While the folder is away, files wait in `%ProgramData%\Gembarq\outbox` on the PC, also after a restart. There is room for 1 GB; `max_mb` under `[outbox]` changes that." /></p>{/if}
    {/if}
  {:else if selection.kind === "field"}
    {@const f = selection.field}
    {@const scope = selection.scope}
    <div class="insp-head">
      <span class="insp-icon" aria-hidden="true"><Icon name={scope === "config" ? "sliders" : "field"} /></span>
      <div class="insp-title">
        <h3>{scope === "config" ? "config" : scope === "global" ? "global" : "local"}.{f.name}</h3>
        <p class="where">{scope === "config" ? tr("Config value") : scope === "global" ? tr("Global state — shared by all stations") : tr("Local state of {1}", scope)}</p>
      </div>
    </div>
    {#if scope === "config"}
      <dl class="facts">
        <dt>{tr("Type")}</dt><dd>{f.typeSrc}</dd>
        {#if f.initSrc}<dt>{tr("Default")}</dt><dd>{f.initSrc}</dd>{/if}
      </dl>
      <p class="hint">{tr("Config values come from instancer.toml on each PC; edit the declaration in the text view.")}</p>
    {:else}
      <FieldEditor
        field={f}
        writableOptions={scope === "global" ? writableByOptions(view) : null}
        typeChoices={fieldTypeChoices(view)}
        {readOnly}
        onSave={upsertField(scope === "global" ? "global" : { station: scope })}
      />
    {/if}
  {:else if selection.kind === "station"}
    {@const s = selection.station}
    <div class="insp-head">
      <span class="insp-icon" aria-hidden="true"><Icon name="station" /></span>
      <div class="insp-title"><h3>{tr("station {1}", s.name)}</h3><p class="where">{tr("A screen of the app")}</p></div>
    </div>
    <h4>{tr("Properties")}</h4>
    <section class="props">
      <PropEditor
        row={{ name: "title", exprSrc: s.titleSrc ?? null, ty: "String", required: false, unknown: false }}
        {readOnly}
        onCommit={setProp(s.node)}
        suggest={suggestProp(s.span.from, `station ${s.name} { `, " = ")}
      />
    </section>
    {@render addButtons([{ what: "field", scope: s.name }, { what: "behavior", scope: s.name }])}
  {:else if selection.kind === "event"}
    {@const ev = selection.event}
    {@const evScope = selection.scope}
    <div class="insp-head">
      <LookIcon look={triggerLook(ev.triggerSrc, view, view.stations.find((x) => x.name === evScope) ?? null)} size={32} />
      <div class="insp-title">
        <h3 title={tr("on {1}", ev.triggerSrc)}>{ev.triggerWords || `on ${ev.triggerSrc}`}</h3>
        <p class="where">{evScope === "app" ? tr("An event of the whole app") : tr("An event of {1}", evScope)}{ev.label ? ` · ${ev.label}` : ""}</p>
      </div>
    </div>
    {#if ev.guardSrc}<p class="where" title={tr("when {1}", ev.guardSrc)}>{tr("Only if {1}", ev.guardWords?.length ? ev.guardWords.join(tr(", and ")) : ev.guardSrc)}</p>{/if}
    <label class="policy">
      <span>{tr("If it happens again while still running")}</span>
      <select aria-label={tr("Policy")} value={ev.policy} disabled={readOnly} title={policyWords(ev.policy).tip} onchange={(e) => setPolicy(ev.node, e.currentTarget.value)}>
        {#each ["drop_if_busy", "cancel_previous", "queue"] as p (p)}<option value={p}>{policyWords(p).choice}</option>{/each}
      </select>
    </label>
    {#if onAskHelper}
      <button class="btn small helper-btn" onclick={() => onAskHelper(ev, evScope)}><Icon name="sparkle" size={12} /> {tr("Ask the helper…")}</button>
      <HelpTip topic={tr("the helper")} text={tr("Describe a change in a sentence; a model on this computer rewrites this event and the compiler checks it.")} />
    {/if}
  {:else if selection.kind === "decl" && connection}
    <ConnectionPanel {view} api={connection.api} endpoint={connection.endpoint} {readOnly} {run} {onConnect} {onTool} {canTest} {onSelect} />
  {:else if selection.kind === "decl"}
    <div class="insp-head">
      <span class="insp-icon" aria-hidden="true"><Icon name="type" /></span>
      <div class="insp-title"><h3>{selection.what} {selection.name}</h3><p class="where">{tr("Edit the declaration in the code view.")}</p></div>
    </div>
  {/if}

  {#if docTarget && !adding}
    <div class="describe">
      <div class="with-help"><label for="insp-doc"><h4>{tr("Description")}</h4></label><HelpTip topic={tr("this text")} text={tr("Kept in the code as /// lines above it. Saved when you leave the box; Ctrl+Enter saves now.")} /></div>
      <textarea
        id="insp-doc"
        rows="3"
        bind:value={docDraft}
        disabled={readOnly}
        placeholder={tr("What is this {1} for? Shown in diagrams and the generated docs.", docTarget.what)}
        onblur={saveDoc}
        onkeydown={docKey}
      ></textarea>
      {#if docError}<p class="error" role="alert">{docError}</p>{/if}
    </div>
  {/if}

  {#if renameTarget && !adding}
    <form class="rename" onsubmit={rename}>
      <h4>{tr("Rename")}</h4>
      <input aria-label={tr("New name")} bind:value={renameDraft} disabled={readOnly} spellcheck="false" />
      <button type="submit" disabled={readOnly || renameDraft === renameTarget.name}>{tr("Rename")}</button>
      {#if renameError}<p class="error" role="alert">{renameError}</p>{/if}
    </form>
  {/if}
</aside>
