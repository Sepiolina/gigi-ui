<script lang="ts">
  import ProblemDot from "./ProblemDot.svelte";
  import type { Snippet } from "svelte";
  import type { BranchView, NodeRef, StmtView } from "@gembarq/ir-types/edit";
  import { actionKind, condWords, joinConditions, segments, splitConditions, type StmtSlot } from "../model/sheet.js";
  import { describeAction, fillTemplate, type PickItem } from "../model/catalog.js";
  import ConditionAdd from "./ConditionAdd.svelte";
  import InlineEdit from "./InlineEdit.svelte";
  import Picker from "./Picker.svelte";
  import SheetBlock from "./SheetBlock.svelte";
  import type { SheetCtx } from "./sheet-ctx.js";

  interface Props {
    ctx: SheetCtx;
    /** Event, branch, arm or `for` statement holding `body` (the `insert_stmt` block). */
    holder: NodeRef;
    body: readonly StmtView[];
    depth: number;
    /** Left cell of the first row: trigger and conditions, a branch head, an arm pattern. */
    head: Snippet;
    /** Statement this block belongs to, if its first row can be dragged (sub-event, match, for). */
    dragNode?: { node: NodeRef; slot: StmtSlot } | undefined;
    /** Extra class for the first row (`event`, `branch`, `arm`). */
    kind: string;
    /** Trigger of the event this block is in: its values can be tested in conditions (A-45). */
    trigger?: string | null;
  }

  let { ctx, holder, body, depth, head, dragNode, kind, trigger = null }: Props = $props();

  const segs = $derived(segments(body));
  const first = $derived(segs[0]?.kind === "actions" ? segs[0] : null);
  const rest = $derived(first ? segs.slice(1) : segs);

  let adding = $state<"pick" | "action" | "sub" | null>(null);
  /** A picked template still to be completed in the text field. */
  let template = $state<{ text: string; cursor: number } | null>(null);

  async function pick(item: PickItem): Promise<void> {
    if (item.needsInput) {
      template = fillTemplate(item.src);
      adding = "action";
      return;
    }
    const err = await insert(body.length, item.src);
    if (!err) adding = null;
  }

  function slotAfter(index: number): StmtSlot {
    return { holder, index };
  }

  async function insert(index: number, stmtSrc: string): Promise<string | null> {
    return ctx.run({ kind: "insert_stmt", block: holder, index, stmtSrc });
  }

  function dragStart(e: DragEvent, node: NodeRef, slot: StmtSlot): void {
    if (ctx.readOnly) return;
    ctx.drag = { node, from: slot };
    e.dataTransfer?.setData("text/plain", node.path);
    if (e.dataTransfer) e.dataTransfer.effectAllowed = "move";
  }

  function dragOver(e: DragEvent, index: number): void {
    if (!ctx.drag) return;
    e.preventDefault();
    const el = e.currentTarget as HTMLElement;
    const r = el.getBoundingClientRect();
    const after = e.clientY > r.top + r.height / 2;
    ctx.dropAt = slotAfter(after ? index + 1 : index);
  }

  function dragOverEnd(e: DragEvent): void {
    if (!ctx.drag) return;
    e.preventDefault();
    ctx.dropAt = slotAfter(body.length);
  }

  function dropHere(e: DragEvent): void {
    e.preventDefault();
    void ctx.drop();
  }

  const isDropAt = (index: number) => ctx.dropAt?.holder.path === holder.path && ctx.dropAt.index === index;

  async function setBranchConds(b: BranchView, conds: string[]): Promise<string | null> {
    const src = joinConditions(conds);
    if (src === null && b.kind === "when") return "A sub-event needs at least one condition";
    return ctx.run({ kind: "set_condition", node: b.node, condSrc: src });
  }
</script>

{#snippet actionRow(stmt: StmtView, index: number)}
  <div
    class="action"
    class:drop-before={isDropAt(index)}
    data-path={stmt.node.path}
    draggable={!ctx.readOnly}
    role="listitem"
    ondragstart={(e) => dragStart(e, stmt.node, { holder, index })}
    ondragover={(e) => dragOver(e, index)}
    ondrop={dropHere}
    ondragend={() => {
      ctx.drag = null;
      ctx.dropAt = null;
    }}
  >
    <span class="grip" aria-hidden="true">⋮⋮</span>
    <span class="akind akind-{actionKind(stmt)}">{actionKind(stmt)}</span>
    <InlineEdit
      value={stmt.src ?? ""}
      label="Action"
      readOnly={ctx.readOnly}
      chip="code"
      display={describeAction(stmt.src ?? "")}
      onCommit={(src) => ctx.run({ kind: "replace_stmt", node: stmt.node, stmtSrc: src })}
    />
    <ProblemDot path={stmt.node.path} what="this action" />
    <button class="del" aria-label="Delete action" disabled={ctx.readOnly} onclick={() => ctx.run({ kind: "delete_node", node: stmt.node })}>×</button>
  </div>
{/snippet}

{#snippet actions(items: readonly { stmt: StmtView; index: number }[])}
  <div class="actions" role="list">
    {#each items as it (it.stmt.node.path)}
      {@render actionRow(it.stmt, it.index)}
    {/each}
  </div>
{/snippet}

{#snippet condChips(conds: string[], words: readonly string[] | undefined, save: (next: string[]) => Promise<string | null>, removable: boolean)}
  <div class="conds">
    {#each conds as c, i (i + c)}
      <div class="cond">
        <InlineEdit
          value={c}
          label="Condition"
          readOnly={ctx.readOnly}
          chip="code"
          display={condWords(words, conds, i, i === 0 ? "" : "and")}
          onCommit={(src) => save(conds.map((x, j) => (j === i ? src : x)))}
        />
        {#if removable || conds.length > 1}
          <button class="del" aria-label="Delete condition" disabled={ctx.readOnly} onclick={() => save(conds.filter((_, j) => j !== i))}>×</button>
        {/if}
      </div>
    {/each}
    {#if !ctx.readOnly}
      <ConditionAdd items={() => ctx.conditions(trigger)} onCommit={(src) => save([...conds, src])} />
    {/if}
  </div>
{/snippet}

<div
  class="row {kind}"
  role="group"
  class:selected={ctx.selected === holder.path}
  style:--depth={depth}
  data-path={holder.path}
  draggable={dragNode && !ctx.readOnly ? true : undefined}
  ondragstart={dragNode ? (e) => dragStart(e, dragNode.node, dragNode.slot) : undefined}
  ondragend={() => {
    ctx.drag = null;
    ctx.dropAt = null;
  }}
>
  <div class="cond-cell"><ProblemDot path={holder.path} what={kind === "event-head" ? "this event" : "this block"} />{@render head()}</div>
  <div class="act-cell">
    {#if first}{@render actions(first.items)}{/if}
  </div>
</div>

{#each rest as seg (seg.kind === "compound" ? seg.stmt.node.path : `a${seg.items[0]?.index}`)}
  {#if seg.kind === "actions"}
    <div class="row then" style:--depth={depth}>
      <div class="cond-cell"><span class="muted">then</span></div>
      <div class="act-cell">{@render actions(seg.items)}</div>
    </div>
  {:else if seg.stmt.kind === "sub_event"}
    {@const sub = seg.stmt}
    {@const branches = sub.branches ?? []}
    {@const hasElse = branches.some((b) => b.kind === "else")}
    {#each branches as b, k (b.node.path)}
      {#snippet branchHead()}
        <div class="head">
          <span class="kw">{b.kind === "when" ? "when" : b.kind === "else_when" ? "else when" : "else"}</span>
          <span class="tools">
            {#if k === 0}
              <button class="tool" disabled={ctx.readOnly} aria-label="Add else when" onclick={() => ctx.run({ kind: "add_branch", node: sub.node, condSrc: "true" })}>+ else when</button>
              {#if !hasElse}
                <button class="tool" disabled={ctx.readOnly} aria-label="Add else" onclick={() => ctx.run({ kind: "add_branch", node: sub.node, condSrc: null })}>+ else</button>
              {/if}
              <button class="del" aria-label="Delete sub-event" disabled={ctx.readOnly} onclick={() => ctx.run({ kind: "delete_node", node: sub.node })}>×</button>
            {:else}
              <button class="del" aria-label="Delete branch" disabled={ctx.readOnly} onclick={() => ctx.run({ kind: "delete_node", node: b.node })}>×</button>
            {/if}
          </span>
        </div>
        {#if b.kind !== "else"}
          {@render condChips(splitConditions(b.condSrc ?? ""), b.condWords, (next) => setBranchConds(b, next), b.kind === "else_when")}
        {/if}
      {/snippet}
      <SheetBlock
        {ctx} {trigger}
        holder={b.node}
        body={b.body}
        depth={depth + 1}
        head={branchHead}
        kind="branch {b.kind}"
        dragNode={k === 0 ? { node: sub.node, slot: { holder, index: seg.index } } : undefined}
      />
    {/each}
  {:else if seg.stmt.kind === "match"}
    {@const m = seg.stmt}
    <div
      class="row match"
      style:--depth={depth + 1}
      data-path={m.node.path}
      draggable={!ctx.readOnly}
      role="group"
      ondragstart={(e) => dragStart(e, m.node, { holder, index: seg.index })}
      ondragend={() => {
        ctx.drag = null;
        ctx.dropAt = null;
      }}
    >
      <div class="cond-cell">
        <ProblemDot path={m.node.path} what="this match" />
        <div class="head">
          <code class="kw">{m.head}</code>
          <span class="tools">
            <button class="del" aria-label="Delete match" disabled={ctx.readOnly} onclick={() => ctx.run({ kind: "delete_node", node: m.node })}>×</button>
          </span>
        </div>
        {#if !ctx.readOnly}
          <InlineEdit value="" label="New arm pattern" placeholder="+ arm" chip="add" onCommit={(src) => ctx.run({ kind: "add_branch", node: m.node, condSrc: src })} />
        {/if}
      </div>
      <div class="act-cell"><span class="muted">result →</span></div>
    </div>
    {#each m.arms ?? [] as arm (arm.node.path)}
      {#snippet armHead()}
        <div class="head">
          <InlineEdit value={arm.condSrc ?? ""} label="Pattern" readOnly={ctx.readOnly} chip="code pattern" onCommit={(src) => ctx.run({ kind: "set_condition", node: arm.node, condSrc: src })} />
          <span class="kw">⇒</span>
          <span class="tools">
            <button class="del" aria-label="Delete arm" disabled={ctx.readOnly} onclick={() => ctx.run({ kind: "delete_node", node: arm.node })}>×</button>
          </span>
        </div>
      {/snippet}
      <SheetBlock {ctx} {trigger} holder={arm.node} body={arm.body} depth={depth + 2} head={armHead} kind="arm" />
    {/each}
  {:else if seg.stmt.kind === "for"}
    {@const f = seg.stmt}
    {#snippet forHead()}
      <div class="head">
        <span class="kw">{f.head}</span>
        <span class="tools">
          <button class="del" aria-label="Delete loop" disabled={ctx.readOnly} onclick={() => ctx.run({ kind: "delete_node", node: f.node })}>×</button>
        </span>
      </div>
    {/snippet}
    <SheetBlock {ctx} {trigger} holder={f.node} body={f.body ?? []} depth={depth + 1} head={forHead} kind="loop" dragNode={{ node: f.node, slot: { holder, index: seg.index } }} />
  {/if}
{/each}

<div
  class="row add-row"
  class:always={body.length === 0 || adding !== null}
  class:drop-before={isDropAt(body.length)}
  style:--depth={depth}
  role="group"
  aria-label="Add to block"
  ondragover={dragOverEnd}
  ondrop={dropHere}
>
  <div class="cond-cell"></div>
  <div class="act-cell">
    {#if adding === "pick"}
      <Picker
        title="Add an action"
        items={ctx.actions}
        onPick={(it) => void pick(it)}
        onCode={() => {
          template = null;
          adding = "action";
        }}
        onClose={() => (adding = null)}
      />
    {:else if adding === "action"}
      <InlineEdit
        value=""
        label="New action"
        placeholder="set local.x = 1"
        editing={true}
        chip="code"
        {...template ? { initial: template.text, cursor: template.cursor } : {}}
        onCommit={async (src) => {
          const err = await insert(body.length, src);
          if (!err) {
            adding = null;
            template = null;
          }
          return err;
        }}
        onCancel={() => {
          adding = null;
          template = null;
        }}
      />
    {:else if adding === "sub"}
      <ConditionAdd
        open={true}
        title="Add a sub-event"
        intro="A sub-event is a smaller event inside this one: its actions run only when its condition is true. Pick the condition now; add its actions after."
        items={() => ctx.conditions(trigger)}
        onCommit={(src) => insert(body.length, `when ${src.trim()} {}`)}
        onClose={() => (adding = null)}
      />
    {:else if !ctx.readOnly}
      <button class="add" onclick={() => (adding = "pick")}>+ Action</button>
      <button class="add" onclick={() => (adding = "sub")}>+ Sub-event</button>
    {/if}
  </div>
</div>
