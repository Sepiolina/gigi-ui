<script lang="ts">
  import { tr } from "../i18n/index.js";
  import Words from "./Words.svelte";
  import { tick, untrack } from "svelte";
  import type { EditCommand, EventView, PolicyKind, Span, ViewModel, WidgetView } from "@gembarq/ir-types/edit";
  import { isWithin } from "../model/canvas.js";
  import { nameWords, policyWords, triggerChoices } from "../model/catalog.js";
  import { insideBlock } from "../model/complete.js";
  import { countActions, eventMatches, triggerLook } from "../model/look.js";
  import { condWords, joinConditions, policyLabel, runInputs, sheetScopes, splitConditions, stmtMoveIndex, type RunInput } from "../model/sheet.js";
  import { openMenu, type OpenMenu } from "./context-menu.js";
  import { floating } from "./floating.js";
  import HelpNote from "./HelpNote.svelte";
  import HelpToggle from "./HelpToggle.svelte";
  import Icon from "./Icon.svelte";
  import { fold, glideFrom, placesOf, still, type Places } from "./motion.js";
  import LookIcon from "./LookIcon.svelte";
  import SheetBlock from "./SheetBlock.svelte";
  import { STEP_HELP, type SheetCtx } from "./sheet-ctx.js";
  import { setShowCode, sheetPrefs } from "./sheet-prefs.svelte.js";
  import Step from "./Step.svelte";

  interface Props {
    view: ViewModel;
    /** The text `view` was read from. */
    text: string;
    /** `app` or `station:<name>`. */
    scope: string;
    selected: string | null;
    readOnly: boolean;
    run: (cmd: EditCommand) => Promise<string | null>;
    /** Resolves when `view` shows every edit made so far. */
    settled?: (() => Promise<void>) | undefined;
    onSelect: (path: string) => void;
    onScope: (scope: string) => void;
    onUndo?: () => void;
    /**
     * Runs event `index` of the app (`scope` `null`) or of a screen in the preview (▶, A-41),
     * with typed values for the trigger's binders.
     */
    onRunEvent?: ((scope: string | null, index: number, values: string[]) => void) | undefined;
    /** Opens the connection forms from an action list (A-49). */
    onConnect?: SheetCtx["connect"];
    /** What the last run of each event did in Preview (A-50). */
    ran?: SheetCtx["ran"];
    /** Path of an event that should ask for its action once it shows (A-53). */
    ask?: string | null;
    /** Shows a right-click menu (A-67); without it the browser's own opens. */
    onMenu?: ((m: OpenMenu) => void) | undefined;
    /** Shows a place in the code. */
    onReveal?: ((span: Span) => void) | undefined;
    /** Auto-names an unnamed widget when an event action targets it. */
    onNameWidget?: ((w: WidgetView) => Promise<string | null>) | undefined;
  }

  let { view, text, scope, selected, readOnly, run, settled, onSelect, onScope, onUndo, onRunEvent, onConnect, ran = null, ask = $bindable(null), onMenu, onReveal, onNameWidget }: Props = $props();

  let sheetEl = $state<HTMLElement | undefined>(undefined);
  let footerEl = $state<HTMLElement | undefined>(undefined);

  // A row picked elsewhere (a diagram box, a Timeline line) scrolls into view (A-41).
  $effect(() => {
    const sel = selected;
    const el = sheetEl;
    if (!sel || !el) return;
    queueMicrotask(() => {
      const row = el.querySelector<HTMLElement>(".event.selected");
      if (row && !row.contains(document.activeElement)) row.scrollIntoView?.({ block: "nearest" });
    });
  });

  /** The ▶ form of the event that needs values first. */
  let runForm = $state<{ path: string; index: number; inputs: RunInput[]; values: string[] } | null>(null);

  function startRun(ev: EventView, index: number): void {
    const inputs = runInputs(ev);
    if (inputs.length === 0) {
      runForm = null;
      onRunEvent?.(current.station?.name ?? null, index, []);
      return;
    }
    runForm = runForm?.path === ev.node.path ? null : { path: ev.node.path, index, inputs, values: inputs.map((x) => x.value) };
  }

  function submitRun(): void {
    const f = runForm;
    if (!f) return;
    runForm = null;
    onRunEvent?.(current.station?.name ?? null, f.index, [...f.values]);
  }

  const scopes = $derived(sheetScopes(view));
  const current = $derived(scopes.find((s) => s.id === scope) ?? scopes[0]!);
  const station = $derived(current.station ?? null);
  const events = $derived(current.events);
  const scopeArg = $derived(current.station ? { station: current.station.name } : ("app" as const));
  let error = $state<string | null>(null);

  async function exec(cmd: EditCommand): Promise<string | null> {
    const err = await run(cmd);
    error = err;
    return err;
  }

  // --- Deleting, with a way back ---------------------------------------------------------------
  let toast = $state<{ text: string; key: number } | null>(null);
  $effect(() => {
    if (!toast) return;
    const t = setTimeout(() => (toast = null), 7000);
    return () => clearTimeout(t);
  });

  let openIn = $state<string | null>(null);
  $effect(() => {
    if (!ask || !events.some((e) => e.node.path === ask)) return;
    openIn = ask;
    ask = null;
  });
  let editing = $state(false);
  let drag = $state.raw<SheetCtx["drag"]>(null);
  let dropAt = $state.raw<SheetCtx["dropAt"]>(null);
  // Accessors, not a state object: rows below set these.
  const ctx: SheetCtx = {
    get readOnly() { return readOnly; },
    get selected() { return selected; },
    get view() { return view; },
    get text() { return text; },
    get station() { return station; },
    settled: () => settled?.() ?? Promise.resolve(),
    run: (cmd: EditCommand) => exec(cmd),
    remove: async (node, what) => {
      if (!(await exec({ kind: "delete_node", node }))) toast = { text: tr("Deleted the {1}.", what), key: Date.now() };
    },
    select: (p: string) => onSelect(p),
    menu: (e, title, entries) => {
      const m = onMenu ? openMenu(e, title, entries) : null;
      if (m) onMenu?.(m);
    },
    get reveal() { return onReveal; },
    get nameWidget() { return onNameWidget; },
    get connect() { return onConnect; },
    get ran() { return ran; },
    get openIn() { return openIn; },
    set openIn(v) { openIn = v; },
    get editing() { return editing; },
    set editing(v) { editing = v; },
    get drag() { return drag; },
    set drag(v) { drag = v; },
    get dropAt() { return dropAt; },
    set dropAt(v) { dropAt = v; },
    drop: async () => {
      const d = drag;
      const to = dropAt;
      drag = null;
      dropAt = null;
      if (!d || !to) return;
      if (isWithin(to.holder.path, d.node.path)) return;
      const index = stmtMoveIndex(d.from, to);
      if (index === null) return;
      await exec({ kind: "move_node", node: d.node, newParent: to.holder, index });
    },
  };

  async function setGuard(ev: EventView, conds: string[]): Promise<string | null> {
    return exec({ kind: "set_condition", node: ev.node, condSrc: joinConditions(conds) });
  }

  async function setPolicy(ev: EventView, kind: PolicyKind): Promise<void> {
    if (kind === ev.policy) return;
    await exec({ kind: "set_policy", event: ev.node, policy: { kind, args: [] } });
  }

  /** Arrow keys, Home and End move between the sheet tabs. */
  function tabKey(e: KeyboardEvent): void {
    const i = scopes.findIndex((x) => x.id === current.id);
    const n = scopes.length;
    const next = e.key === "ArrowRight" ? (i + 1) % n : e.key === "ArrowLeft" ? (i - 1 + n) % n : e.key === "Home" ? 0 : e.key === "End" ? n - 1 : -1;
    if (next < 0) return;
    e.preventDefault();
    const id = scopes[next]!.id;
    onScope(id);
    queueMicrotask(() => (e.currentTarget as HTMLElement | null)?.querySelector<HTMLElement>(`[data-scope="${CSS.escape(id)}"]`)?.focus());
  }

  // --- Adding, moving, copying -------------------------------------------------------------------
  /** Index of the event just added or moved: it gets the focus once the view shows it. */
  let arriving = $state<{ index: number; count: number; openActions: boolean } | null>(null);
  let fresh = $state<string | null>(null);

  $effect(() => {
    const a = arriving;
    if (!a || events.length !== a.count) return;
    const path = events[a.index]?.node.path;
    if (!path) return;
    untrack(() => {
      arriving = null;
      fresh = path;
      onSelect(path);
      if (a.openActions) openIn = path;
      else focusEvent(a.index);
    });
  });

  async function insertAt(index: number, event: Extract<EditCommand, { kind: "insert_event" }>["event"], openActions: boolean): Promise<string | null> {
    const count = events.length + 1;
    const err = await exec({ kind: "insert_event", scope: scopeArg, index, event });
    if (!err) {
      query = "";
      arriving = { index, count, openActions };
    }
    return err;
  }

  const addEvent = (trigger: string) => insertAt(events.length, { triggerSrc: trigger.trim(), body: [] }, true);

  async function duplicate(ev: EventView, i: number): Promise<void> {
    menu = null;
    const body = ev.body.map((s) => text.slice(s.span.from, s.span.to));
    await insertAt(i + 1, { triggerSrc: ev.triggerSrc, body, ...(ev.guardSrc ? { guardSrc: ev.guardSrc } : {}) }, false);
  }

  async function move(ev: EventView, i: number, by: -1 | 1): Promise<void> {
    menu = null;
    const to = i + by;
    if (to < 0 || to >= events.length) return;
    const newParent = { path: `${station ? `station:${station.name}/` : ""}events`, version: ev.node.version };
    if (!(await exec({ kind: "move_node", node: ev.node, newParent, index: to }))) arriving = { index: to, count: events.length, openActions: false };
  }

  async function removeEvent(ev: EventView): Promise<void> {
    menu = null;
    await ctx.remove(ev.node, tr("event"));
  }

  // --- Finding and folding -----------------------------------------------------------------------
  let query = $state("");
  let folded = $state<ReadonlySet<string>>(new Set());
  /** Stays with the event when others are added before it (node paths count from the top). Copies are told apart by their order. */
  const foldKeys = $derived.by(() => {
    const seen = new Map<string, number>();
    return new Map(events.map((ev) => {
      const base = `${current.id}|${ev.label ?? ""}|${ev.triggerSrc}|${ev.guardSrc ?? ""}`;
      const n = seen.get(base) ?? 0;
      seen.set(base, n + 1);
      return [ev.node.path, n ? `${base}|${n}` : base];
    }));
  });
  const foldKey = (ev: EventView): string => foldKeys.get(ev.node.path) ?? "";
  const shown = $derived(events.map((ev, i) => ({ ev, i })).filter(({ ev }) => eventMatches(ev, query)));
  /** Events glide to their new places when one is added, moved, removed or grows (A-63). */
  $effect.pre(() => {
    void events;
    untrack(() => {
      if (!sheetEl || still()) return;
      const places = (): Places => placesOf(sheetEl?.querySelectorAll<HTMLElement>(":scope > .event") ?? [], (el) => el.dataset["key"] ?? "");
      const before = places();
      void tick().then(() => glideFrom(before, places()));
    });
  });

  const allFolded = $derived(events.length > 0 && events.every((ev) => folded.has(foldKey(ev))));

  function setFolded(ev: EventView, on: boolean): void {
    const next = new Set(folded);
    if (on) next.add(foldKey(ev));
    else next.delete(foldKey(ev));
    folded = next;
  }

  function foldAll(): void {
    folded = allFolded ? new Set() : new Set(events.map(foldKey));
  }

  // --- Keyboard ------------------------------------------------------------------------------------
  function focusEvent(i: number): void {
    queueMicrotask(() => sheetEl?.querySelector<HTMLElement>(`[data-index="${i}"]`)?.focus());
  }

  /** Keys on a whole event (not on something inside it). */
  function eventKey(e: KeyboardEvent, ev: EventView, i: number): void {
    if (e.target !== e.currentTarget) {
      if (e.key === "Escape") (e.currentTarget as HTMLElement).focus();
      return;
    }
    const at = shown.findIndex((x) => x.i === i);
    const go = (k: number): void => {
      const t = shown[Math.max(0, Math.min(shown.length - 1, k))];
      if (t) {
        onSelect(t.ev.node.path);
        focusEvent(t.i);
      }
    };
    const act: Record<string, () => void> = {
      ArrowDown: () => (e.altKey && !readOnly ? void move(ev, i, 1) : go(at + 1)),
      ArrowUp: () => (e.altKey && !readOnly ? void move(ev, i, -1) : go(at - 1)),
      Home: () => go(0),
      End: () => go(shown.length - 1),
      ArrowLeft: () => setFolded(ev, true),
      ArrowRight: () => setFolded(ev, false),
      Enter: () => (openIn = readOnly ? null : ev.node.path),
      Delete: () => void (readOnly || removeEvent(ev)),
    };
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "d") act["d"] = () => void (readOnly || duplicate(ev, i));
    else if (e.ctrlKey || e.metaKey) return;
    const f = act[e.key.toLowerCase() === "d" ? "d" : e.key];
    if (!f) return;
    e.preventDefault();
    if (e.key === "Enter") setFolded(ev, false);
    f();
  }

  // --- Right-click (A-67) ------------------------------------------------------------------------
  function eventMenu(e: MouseEvent, ev: EventView, i: number): void {
    const isFolded = folded.has(foldKey(ev));
    ctx.menu(e, ev.triggerWords || ev.triggerSrc, [
      onRunEvent && { label: tr("Try it in the preview"), icon: "play", disabled: readOnly, run: () => startRun(ev, i) },
      { label: tr("Add an action…"), icon: "plus", keys: "Enter", disabled: readOnly, run: () => { setFolded(ev, false); openIn = ev.node.path; } },
      "line",
      { label: tr("Make a copy"), icon: "copy", keys: "Ctrl D", disabled: readOnly, run: () => void duplicate(ev, i) },
      { label: tr("Move up"), icon: "arrow-up", keys: "Alt ↑", disabled: readOnly || i === 0, run: () => void move(ev, i, -1) },
      { label: tr("Move down"), icon: "arrow-down", keys: "Alt ↓", disabled: readOnly || i === events.length - 1, run: () => void move(ev, i, 1) },
      "line",
      { label: isFolded ? tr("Unfold") : tr("Fold"), icon: isFolded ? "expand" : "collapse", keys: isFolded ? "→" : "←", run: () => setFolded(ev, !isFolded) },
      onReveal && { label: tr("Show in the code"), icon: "code", run: () => onReveal(ev.span) },
      "line",
      { label: tr("Delete event"), icon: "trash", keys: "Del", danger: true, disabled: readOnly, run: () => void removeEvent(ev) },
    ]);
  }

  /** The empty part of the sheet. */
  function sheetMenu(e: MouseEvent): void {
    ctx.menu(e, current.label, [
      { label: tr("Add an event…"), icon: "plus", disabled: readOnly, run: () => footerEl?.querySelector("button")?.click() },
      events.length > 0 && { label: allFolded ? tr("Unfold all events") : tr("Fold all events"), icon: allFolded ? "expand" : "collapse", run: foldAll },
    ]);
  }

  // --- The ⋯ menu of an event --------------------------------------------------------------------
  let menu = $state<string | null>(null);
  const POLICIES = ["drop_if_busy", "cancel_previous", "queue"] as const;

  const starters = $derived(events.length === 0 ? triggerChoices(view, station).filter((t) => t.group !== tr("Values")).slice(0, 4) : []);
</script>

<section class="event-sheet" aria-label={tr("Event Sheet")}>
  <header class="pane-toolbar">
    <!-- One tab per sheet: the app's events, then each station's (A-32). -->
    <div class="sheet-tabs" role="tablist" aria-label={tr("Event scope")} tabindex="-1" onkeydown={tabKey}>
      {#each scopes as s (s.id)}
        <button
          role="tab"
          aria-selected={s.id === current.id}
          tabindex={s.id === current.id ? 0 : -1}
          class:active={s.id === current.id}
          title={s.label}
          data-scope={s.id}
          onclick={() => onScope(s.id)}
        ><span>{s.station ? s.station.name : tr("App")}</span><span class="tab-count">{s.events.length}</span></button>
      {/each}
    </div>
    <span class="sheet-tools">
      {#if events.length > 1}
        <label class="sheet-find"><Icon name="search" size={14} /><input type="search" placeholder={tr("Find an event…")} aria-label={tr("Find an event")} bind:value={query} /></label>
        <button class="icon" aria-label={allFolded ? tr("Unfold all") : tr("Fold all")} title={allFolded ? tr("Unfold all events") : tr("Fold all events")} onclick={foldAll}><Icon name={allFolded ? "chevron-down" : "chevron-up"} size={15} /></button>
      {/if}
      <button class="icon" aria-label={tr("Show code")} title={tr("Show the code instead of words")} aria-pressed={sheetPrefs.showCode} onclick={() => setShowCode(!sheetPrefs.showCode)}><Icon name="code" size={15} /></button>
      <HelpToggle topic="sheet" />
    </span>
  </header>
  <HelpNote topic="sheet" text={tr("Read each event like a sentence: when this happens, do these things. Click any part to change it.")} />
  {#if error}<p class="notice error" role="alert">{error} <button class="link" aria-label={tr("Dismiss")} onclick={() => (error = null)}>×</button></p>{/if}

  <div class="sheet" class:dragging={drag !== null} role="list" aria-label={tr("Events")} tabindex="-1" bind:this={sheetEl} oncontextmenu={sheetMenu}>
    {#each shown as { ev, i } (ev.node.path)}
      {@const isFolded = folded.has(foldKey(ev))}
      {@const conds = splitConditions(ev.guardSrc ?? "")}
      {@const place = () => insideBlock(text, ev.span)}
      {#snippet eventHead()}
        <div class="head event-title">
          <button class="icon fold" aria-label={isFolded ? tr("Unfold event") : tr("Fold event")} aria-expanded={!isFolded} onclick={() => setFolded(ev, !isFolded)}><Icon name="chevron-right" size={14} /></button>
          <LookIcon look={triggerLook(ev.triggerSrc, view, station)} size={30} />
          <Step
            {ctx}
            what="trigger"
            value={ev.triggerSrc}
            display={sheetPrefs.showCode ? null : ev.triggerWords || null}
            title={tr("When should this happen?")}
            help={STEP_HELP.trigger}
            topic="trigger"
            class="trigger"
            onCommit={(src) => exec({ kind: "set_trigger", event: ev.node, triggerSrc: src })}
          />
          <span class="tools">
            {#if onRunEvent}
              <button
                class="run-event"
                aria-label={tr("Run this event in the preview")}
                title={tr("Try it: run as if this happened now")}
                aria-expanded={runInputs(ev).length > 0 ? runForm?.path === ev.node.path : undefined}
                disabled={readOnly}
                onclick={() => startRun(ev, i)}><Icon name="play" size={12} /></button>
            {/if}
            <span class="menu-anchor">
              <button class="icon" aria-label={tr("More for this event")} title={tr("Copy, move, delete…")} aria-haspopup="true" aria-expanded={menu === ev.node.path} disabled={readOnly} onclick={() => (menu = menu === ev.node.path ? null : ev.node.path)}><Icon name="more" size={16} /></button>
              {#if menu === ev.node.path}
                <!-- svelte-ignore a11y_no_static_element_interactions -->
                <div class="floating event-menu" use:floating={{ onAway: () => (menu = null) }} onkeydown={(e) => { if (e.key === "Escape") { e.stopPropagation(); menu = null; } }}>
                  <button onclick={() => void duplicate(ev, i)}><Icon name="copy" size={15} /> {tr("Make a copy")} <kbd>Ctrl D</kbd></button>
                  <button disabled={i === 0} onclick={() => void move(ev, i, -1)}><Icon name="arrow-up" size={15} /> {tr("Move up")} <kbd>Alt ↑</kbd></button>
                  <button disabled={i === events.length - 1} onclick={() => void move(ev, i, 1)}><Icon name="arrow-down" size={15} /> {tr("Move down")} <kbd>Alt ↓</kbd></button>
                  <fieldset>
                    <legend>{tr("If it happens again while still running")}</legend>
                    {#each POLICIES as p (p)}
                      <label title={policyWords(p).tip}><input type="radio" name="policy-{i}" checked={p === ev.policy} onchange={() => { menu = null; void setPolicy(ev, p); }} /> {policyWords(p).choice}</label>
                    {/each}
                  </fieldset>
                  <button class="danger" onclick={() => void removeEvent(ev)}><Icon name="trash" size={15} /> {tr("Delete event")} <kbd>Del</kbd></button>
                </div>
              {/if}
            </span>
          </span>
        </div>
        {#if runForm && runForm.path === ev.node.path}
          <form
            class="run-form"
            aria-label={tr("Run this event")}
            onsubmit={(e) => {
              e.preventDefault();
              submitRun();
            }}
          >
            {#each runForm.inputs as inp, k (inp.name)}
              <label><span class="run-name">{nameWords(inp.name)}</span><input bind:value={runForm.values[k]} placeholder={inp.hint} title={inp.hint} /></label>
            {/each}
            <button class="btn primary small" type="submit"><Icon name="play" size={12} />{tr("Run")}</button>
            <button class="btn small" type="button" onclick={() => (runForm = null)}>{tr("Cancel")}</button>
          </form>
        {/if}
        {@const times = ran?.events.get(ev.node.path) ?? 0}
        {#if ev.label || ev.policyExplicit || times}
          <div class="head tags">
            {#if ev.label}<span class="label-tag" title={tr("The event's name in the code")}>{ev.label}</span>{/if}
            {#if times}<span class="label-tag ran-tag" title={tr("In Preview since your last edit. The check marks show what the last run did.")}><Icon name="check" size={11} /> {times === 1 ? tr("Ran once") : tr("Ran {1} times", times)}</span>{/if}
            {#if ev.policyExplicit}<span class="label-tag policy" title={`${policyWords(ev.policy).tip} · ${policyLabel(ev)}`}>{policyWords(ev.policy).label}</span>{/if}
          </div>
        {/if}
        <div class="conds">
          {#each conds as c, j (j + c)}
            <div class="cond">
              <Step
                {ctx}
                what="condition"
                value={c}
                display={sheetPrefs.showCode ? null : condWords(ev.guardWords, conds, j, j === 0 ? tr("if") : tr("and"))}
                title={tr("Change this condition")}
                help={STEP_HELP.condition}
                topic="condition"
                {place}
                onCommit={(src) => setGuard(ev, conds.map((x, k) => (k === j ? src : x)))}
              />
              <button class="del" aria-label={tr("Delete condition")} title={tr("Delete")} disabled={readOnly} onclick={() => setGuard(ev, conds.filter((_, k) => k !== j))}><Icon name="close" size={13} /></button>
            </div>
          {/each}
          {#if !readOnly}
            <Step {ctx} what="condition" title={tr("Add a condition")} help={STEP_HELP.condition} topic="condition" {place} class="quiet" onCommit={(src) => setGuard(ev, [...conds, src])}>{tr("+ condition")}</Step>
          {/if}
        </div>
      {/snippet}
      <!-- svelte-ignore a11y_no_noninteractive_tabindex, a11y_no_noninteractive_element_interactions -->
      <div
        class="event"
        class:selected={selected !== null && isWithin(selected, ev.node.path)}
        class:folded={isFolded}
        class:fresh={fresh === ev.node.path}
        role="listitem"
        tabindex="0"
        data-index={i}
        data-key={foldKey(ev)}
        aria-label={tr("Event {1}: on {2}", i + 1, ev.triggerSrc)}
        onclickcapture={() => onSelect(ev.node.path)}
        oncontextmenucapture={() => onSelect(ev.node.path)}
        oncontextmenu={(e) => eventMenu(e, ev, i)}
        onkeydown={(e) => eventKey(e, ev, i)}
      >
        {#if isFolded}
          {@const n = countActions(ev.body)}
          <button class="folded-row" aria-label={tr("Unfold event")} transition:fold onclick={() => setFolded(ev, false)}>
            <Icon name="chevron-right" size={14} />
            <LookIcon look={triggerLook(ev.triggerSrc, view, station)} size={24} />
            <span class="folded-words">{ev.triggerWords || ev.triggerSrc}</span>
            <span class="muted">{n === 1 ? tr("1 action") : tr("{1} actions", n)}</span>
          </button>
        {:else}
          <div class="event-body" transition:fold><SheetBlock {ctx} holder={ev.node} body={ev.body} depth={0} head={eventHead} kind="event-head" {place} /></div>
        {/if}
      </div>
    {:else}
      {#if events.length > 0}
        <p class="muted empty-sheet">{tr("No event has “{1}”.", query)} <button class="link" onclick={() => (query = "")}>{tr("Show all events")}</button></p>
      {:else}
        <div class="empty-sheet first-event">
          <LookIcon look={{ icon: "events", tone: "press" }} size={48} />
          <p class="empty-title">{tr("Nothing happens here yet")}</p>
          <p class="muted"><Words text={station ? "An event makes this screen do something: **when** something happens, **do** this." : "An event makes the app do something: **when** something happens, **do** this."} /> {starters.length && !readOnly ? tr("Pick one to start:") : ""}</p>
          {#if !readOnly}
            <div class="starters">
              {#each starters as t (t.src)}
                <button onclick={() => void addEvent(t.src)}><LookIcon look={triggerLook(t.src, view, station)} size={28} /><span>{t.label}</span></button>
              {/each}
            </div>
          {/if}
        </div>
      {/if}
    {/each}
  </div>

  {#if toast}
    {#key toast.key}
      <div class="sheet-toast" role="status">
        <Icon name="trash" size={14} /> {toast.text}
        {#if onUndo}<button class="link" onclick={() => { toast = null; onUndo?.(); }}>{tr("Undo")}</button>{/if}
        <button class="icon" aria-label={tr("Dismiss")} onclick={() => (toast = null)}><Icon name="close" size={12} /></button>
      </div>
    {/key}
  {/if}

  <footer class="sheet-footer" bind:this={footerEl}>
    <Step {ctx} what="trigger" title={tr("When should this happen?")} help={STEP_HELP.trigger} topic="trigger" class="big" onCommit={addEvent}>{tr("+ Event")}</Step>
  </footer>
</section>
