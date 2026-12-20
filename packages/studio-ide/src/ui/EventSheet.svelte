<script lang="ts">
  import type { EditCommand, EventView, PolicyKind, ViewModel } from "@gembarq/ir-types/edit";
  import { isWithin } from "../model/canvas.js";
  import { joinConditions, policyLabel, sheetScopes, splitConditions, stmtMoveIndex } from "../model/sheet.js";
  import { actionChoices, triggerChoices, type PickItem } from "../model/catalog.js";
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
  }

  let { view, scope, selected, readOnly, run, onSelect, onScope }: Props = $props();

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
    <label>
      <span class="muted">Sheet</span>
      <select aria-label="Event scope" value={current.id} onchange={(e) => onScope(e.currentTarget.value)}>
        {#each scopes as s (s.id)}<option value={s.id}>{s.label} ({s.events.length})</option>{/each}
      </select>
    </label>
    <span class="legend muted">Conditions on the left, actions on the right. Rows run top to bottom, in text order.</span>
  </header>
  {#if error}<p class="notice error" role="alert">{error} <button class="link" aria-label="Dismiss" onclick={() => (error = null)}>×</button></p>{/if}

  <div class="sheet" class:dragging={ctx.drag !== null} role="list" aria-label="Events">
    {#each current.events as ev, i (ev.node.path)}
      {#snippet eventHead()}
        <div class="head">
          <span class="kw">on</span>
          <InlineEdit
            value={ev.triggerSrc}
            label="Trigger"
            readOnly={readOnly}
            chip="code trigger"
            onCommit={(src) => exec({ kind: "set_trigger", event: ev.node, triggerSrc: src })}
          />
          {#if ev.label}<span class="label-tag" title="Label">as {ev.label}</span>{/if}
          <span class="tools">
            <button class="del" aria-label="Delete event" disabled={readOnly} onclick={() => exec({ kind: "delete_node", node: ev.node })}>×</button>
          </span>
        </div>
        <div class="head">
          <select
            class="chip policy"
            class:explicit={ev.policyExplicit}
            aria-label="Policy"
            title="Concurrency policy"
            value={ev.policy}
            disabled={readOnly}
            onchange={(e) => setPolicy(ev, e.currentTarget.value as PolicyKind)}
          >
            {#each ["drop_if_busy", "cancel_previous", "queue"] as p (p)}
              <option value={p}>{p === ev.policy ? policyLabel(ev) : p}</option>
            {/each}
          </select>
        </div>
        <div class="conds">
          {#each splitConditions(ev.guardSrc ?? "") as c, j (j + c)}
            {@const conds = splitConditions(ev.guardSrc ?? "")}
            <div class="cond">
              <InlineEdit value={c} label="Condition" {readOnly} chip="code" onCommit={(src) => setGuard(ev, conds.map((x, k) => (k === j ? src : x)))} />
              <button class="del" aria-label="Delete condition" disabled={readOnly} onclick={() => setGuard(ev, conds.filter((_, k) => k !== j))}>×</button>
            </div>
          {/each}
          {#if !readOnly}
            <InlineEdit value="" label="New condition" placeholder="+ condition" chip="add" onCommit={(src) => setGuard(ev, [...splitConditions(ev.guardSrc ?? ""), src])} />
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
        <SheetBlock {ctx} holder={ev.node} body={ev.body} depth={0} head={eventHead} kind="event-head" />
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
