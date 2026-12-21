<script lang="ts">
  import type { EditCommand, EventView, PolicyKind, ViewModel } from "@gembarq/ir-types/edit";
  import { isWithin } from "../model/canvas.js";
  import { condWords, joinConditions, policyLabel, runInputs, sheetScopes, splitConditions, stmtMoveIndex, type RunInput } from "../model/sheet.js";
  import { actionChoices, conditionChoices, policyWords, triggerChoices, type PickItem } from "../model/catalog.js";
  import Icon from "./Icon.svelte";
  import ConditionAdd from "./ConditionAdd.svelte";
  import InlineEdit from "./InlineEdit.svelte";
  import Picker from "./Picker.svelte";
  import SheetBlock from "./SheetBlock.svelte";
  import type { SheetCtx } from "./sheet-ctx.js";

  interface Props {
    view: ViewModel;
    /** `app` or `station:<name>`. */
    scope: string;
    selected: string | null;
    readOnly: boolean;
    run: (cmd: EditCommand) => Promise<string | null>;
    onSelect: (path: string) => void;
    onScope: (scope: string) => void;
    /**
     * Runs event `index` of the app (`scope` `null`) or of a screen in the preview (▶, A-41),
     * with typed values for the trigger's binders.
     */
    onRunEvent?: (scope: string | null, index: number, values: string[]) => void;
  }

  let { view, scope, selected, readOnly, run, onSelect, onScope, onRunEvent }: Props = $props();

  let sheetEl = $state<HTMLElement | undefined>(undefined);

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
  let addingEvent = $state<false | "pick" | "code">(false);
  const station = $derived(current.station ?? null);
  const triggers = $derived(triggerChoices(view, station));
  const actions = $derived(actionChoices(view, station));
  let error = $state<string | null>(null);

  async function exec(cmd: EditCommand): Promise<string | null> {
    const err = await run(cmd);
    error = err;
    return err;
  }

  const ctx: SheetCtx = $state({
    readOnly: false,
    selected: null,
    run: (cmd: EditCommand) => exec(cmd),
    select: (p: string) => onSelect(p),
    actions: [],
    conditions: (t: string | null) => conditionChoices(view, station, t),
    drag: null,
    dropAt: null,
    drop: async () => {
      const d = ctx.drag;
      const to = ctx.dropAt;
      ctx.drag = null;
      ctx.dropAt = null;
      if (!d || !to) return;
      if (isWithin(to.holder.path, d.node.path)) return;
      const index = stmtMoveIndex(d.from, to);
      if (index === null) return;
      await exec({ kind: "move_node", node: d.node, newParent: to.holder, index });
    },
  });

  $effect.pre(() => {
    ctx.actions = actions;
  });

  async function pickTrigger(item: PickItem): Promise<void> {
    await addEvent(item.src);
  }

  $effect.pre(() => {
    ctx.readOnly = readOnly;
    ctx.selected = selected;
  });

  const scopeArg = $derived(current.station ? { station: current.station.name } : ("app" as const));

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

  async function addEvent(trigger: string): Promise<string | null> {
    const err = await exec({
      kind: "insert_event",
      scope: scopeArg,
      index: current.events.length,
      event: { triggerSrc: trigger.trim(), body: [] },
    });
    if (!err) addingEvent = false;
    return err;
  }
</script>

<section class="event-sheet" aria-label="Event Sheet">
  <header class="pane-toolbar">
    <!-- One tab per sheet: the app's events, then each station's (A-32). -->
    <div class="sheet-tabs" role="tablist" aria-label="Event scope" tabindex="-1" onkeydown={tabKey}>
      {#each scopes as s (s.id)}
        <button
          role="tab"
          aria-selected={s.id === current.id}
          tabindex={s.id === current.id ? 0 : -1}
          class:active={s.id === current.id}
          title={s.label}
          data-scope={s.id}
          onclick={() => onScope(s.id)}
        ><span>{s.station ? s.station.name : "App"}</span><span class="tab-count">{s.events.length}</span></button>
      {/each}
    </div>
    <span class="legend muted" title="Rows run top to bottom, in text order.">Conditions on the left, actions on the right.</span>
  </header>
  {#if error}<p class="notice error" role="alert">{error} <button class="link" aria-label="Dismiss" onclick={() => (error = null)}>×</button></p>{/if}

  <div class="sheet" class:dragging={ctx.drag !== null} role="list" aria-label="Events" bind:this={sheetEl}>
    {#each current.events as ev, i (ev.node.path)}
      {#snippet eventHead()}
        <div class="head">
          {#if !ev.triggerWords}<span class="kw">on</span>{/if}
          <InlineEdit
            value={ev.triggerSrc}
            label="Trigger"
            readOnly={readOnly}
            chip="code trigger"
            display={ev.triggerWords || null}
            onCommit={(src) => exec({ kind: "set_trigger", event: ev.node, triggerSrc: src })}
          />
          {#if ev.label}<span class="label-tag" title="Label">as {ev.label}</span>{/if}
          <span class="tools">
            {#if onRunEvent}
              <button
                class="run-event"
                aria-label="Run this event in the preview"
                title="Run in the preview: as if its trigger happened now"
                aria-expanded={runInputs(ev).length > 0 ? runForm?.path === ev.node.path : undefined}
                disabled={readOnly}
                onclick={() => startRun(ev, i)}><Icon name="play" size={12} /></button>
            {/if}
            <button class="del" aria-label="Delete event" disabled={readOnly} onclick={() => exec({ kind: "delete_node", node: ev.node })}>×</button>
          </span>
        </div>
        {#if runForm && runForm.path === ev.node.path}
          <form
            class="run-form"
            aria-label="Run this event"
            onsubmit={(e) => {
              e.preventDefault();
              submitRun();
            }}
          >
            {#each runForm.inputs as inp, k (inp.name)}
              <label><span class="run-name">{inp.name}</span><input bind:value={runForm.values[k]} placeholder={inp.hint} title={inp.hint} /></label>
            {/each}
            <button class="btn primary small" type="submit"><Icon name="play" size={12} />Run</button>
            <button class="btn small" type="button" onclick={() => (runForm = null)}>Cancel</button>
          </form>
        {/if}
        <div class="head">
          <select
            class="chip policy"
            class:explicit={ev.policyExplicit}
            aria-label="Policy"
            title={policyWords(ev.policy).tip}
            value={ev.policy}
            disabled={readOnly}
            onchange={(e) => setPolicy(ev, e.currentTarget.value as PolicyKind)}
          >
            {#each ["drop_if_busy", "cancel_previous", "queue"] as p (p)}
              {@const args = p === ev.policy ? policyLabel(ev).slice(p.length) : ""}
              <option value={p} title={policyWords(p).tip}>{policyWords(p).label}{args ? ` ${args}` : ""}</option>
            {/each}
          </select>
        </div>
        <div class="conds">
          {#each splitConditions(ev.guardSrc ?? "") as c, j (j + c)}
            {@const conds = splitConditions(ev.guardSrc ?? "")}
            <div class="cond">
              <InlineEdit
                value={c}
                label="Condition"
                {readOnly}
                chip="code"
                display={condWords(ev.guardWords, conds, j, j === 0 ? "if" : "and")}
                onCommit={(src) => setGuard(ev, conds.map((x, k) => (k === j ? src : x)))}
              />
              <button class="del" aria-label="Delete condition" disabled={readOnly} onclick={() => setGuard(ev, conds.filter((_, k) => k !== j))}>×</button>
            </div>
          {/each}
          {#if !readOnly}
            <ConditionAdd items={() => ctx.conditions(ev.triggerSrc)} onCommit={(src) => setGuard(ev, [...splitConditions(ev.guardSrc ?? ""), src])} />
          {/if}
        </div>
      {/snippet}
      <div
        class="event"
        class:selected={selected !== null && isWithin(selected, ev.node.path)}
        role="listitem"
        aria-label={`Event ${i + 1}: on ${ev.triggerSrc}`}
        onclickcapture={() => onSelect(ev.node.path)}
      >
        <SheetBlock {ctx} holder={ev.node} body={ev.body} depth={0} head={eventHead} kind="event-head" trigger={ev.triggerSrc} />
      </div>
    {:else}
      <p class="muted empty-sheet">No events in this sheet yet.</p>
    {/each}
  </div>

  <footer class="sheet-footer">
    {#if addingEvent === "pick"}
      <Picker
        title="When should this happen?"
        items={triggers}
        onPick={(it) => void pickTrigger(it)}
        onCode={() => (addingEvent = "code")}
        onClose={() => (addingEvent = false)}
      />
    {:else if addingEvent === "code"}
      <InlineEdit value="" label="New event trigger" placeholder="scanner.scan(code)" editing={true} chip="code" onCommit={addEvent} onCancel={() => (addingEvent = false)} />
    {:else}
      <button class="add" disabled={readOnly} onclick={() => (addingEvent = "pick")}>+ Event</button>
    {/if}
  </footer>
</section>
