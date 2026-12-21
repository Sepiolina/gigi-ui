<script lang="ts">
  import type { Snippet } from "svelte";
  import type { BranchView, NodeRef, StmtView } from "@gembarq/ir-types/edit";
  import { actionParts, describeHead, describePattern } from "../model/catalog.js";
  import { insideBlock, suggestIn, type FieldPlace } from "../model/complete.js";
  import { actionLook } from "../model/look.js";
  import { condWords, joinConditions, segments, splitConditions, type StmtSlot } from "../model/sheet.js";
  import Icon from "./Icon.svelte";
  import InlineEdit from "./InlineEdit.svelte";
  import LookIcon from "./LookIcon.svelte";
  import ProblemDot from "./ProblemDot.svelte";
  import SheetBlock from "./SheetBlock.svelte";
  import { STEP_HELP, type SheetCtx } from "./sheet-ctx.js";
  import { sheetPrefs } from "./sheet-prefs.svelte.js";
  import Step from "./Step.svelte";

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
    /** Where this block's steps stand in the file: which names they can use (A-47). */
    place: () => FieldPlace;
  }

  let { ctx, holder, body, depth, head, dragNode, kind, place }: Props = $props();

  const segs = $derived(segments(body));
  const first = $derived(segs[0]?.kind === "actions" ? segs[0] : null);
  const rest = $derived(first ? segs.slice(1) : segs);
  const canDrag = $derived(!ctx.readOnly && !ctx.editing);

  let adding = $state(false);
  let addingSub = $state(false);
  /** Index of a sub-event just added here: its own "+ Action" list opens next. */
  let newSub = $state<number | null>(null);

  $effect(() => {
    if (ctx.openIn !== holder.path) return;
    ctx.openIn = null;
    adding = true;
  });

  $effect(() => {
    const branch = newSub === null ? undefined : body[newSub]?.branches?.[0];
    if (!branch) return;
    newSub = null;
    ctx.openIn = branch.node.path;
  });

  async function insert(index: number, stmtSrc: string): Promise<string | null> {
    return ctx.run({ kind: "insert_stmt", block: holder, index, stmtSrc });
  }

  function dragStart(e: DragEvent, node: NodeRef, slot: StmtSlot): void {
    if (!canDrag) return;
    e.stopPropagation();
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
    ctx.dropAt = { holder, index: after ? index + 1 : index };
  }

  function dragOverEnd(e: DragEvent): void {
    if (!ctx.drag) return;
    e.preventDefault();
    ctx.dropAt = { holder, index: body.length };
  }

  function dropHere(e: DragEvent): void {
    e.preventDefault();
    void ctx.drop();
  }

  function dragEnd(): void {
    ctx.drag = null;
    ctx.dropAt = null;
  }

  const isDropAt = (index: number) => ctx.dropAt?.holder.path === holder.path && ctx.dropAt.index === index;
  const within = (x: { span: { from: number; to: number } }, pattern?: string | null) => () => insideBlock(ctx.text, x.span, pattern);

  async function setBranchConds(b: BranchView, conds: string[]): Promise<string | null> {
    const src = joinConditions(conds);
    if (src === null && b.kind === "when") return "A sub-event needs at least one condition";
    return ctx.run({ kind: "set_condition", node: b.node, condSrc: src });
  }

  /** The whole text of an "ask and wait" block, if its question can be changed in a form. */
  function askSource(m: StmtView): string | null {
    return /^match\s+await\s+\w+\.\w+\(/.test(m.head ?? "") ? ctx.text.slice(m.span.from, m.span.to) : null;
  }

  const kindOf = (name: string): string | undefined => [...(ctx.station?.behaviors ?? []), ...ctx.view.behaviors].find((b) => b.name === name)?.kind;
  const isErr = (src: string | null | undefined): boolean => /^Err\b/.test((src ?? "").trim());
</script>

{#snippet actionRow(stmt: StmtView, index: number)}
  <div
    class="action"
    class:drop-before={isDropAt(index)}
    data-path={stmt.node.path}
    draggable={canDrag}
    role="listitem"
    ondragstart={(e) => dragStart(e, stmt.node, { holder, index })}
    ondragover={(e) => dragOver(e, index)}
    ondrop={dropHere}
    ondragend={dragEnd}
  >
    <span class="grip" aria-hidden="true" title="Drag to move"><Icon name="grip" size={14} /></span>
    <LookIcon look={actionLook(stmt.src ?? "")} />
    <Step
      {ctx}
      what="action"
      value={stmt.src ?? ""}
      display={sheetPrefs.showCode ? null : actionParts(stmt.src ?? "", kindOf)}
      title="Change this action"
      help={STEP_HELP.action}
      topic="action"
      {place}
      onCommit={(src) => ctx.run({ kind: "replace_stmt", node: stmt.node, stmtSrc: src })}
    />
    <ProblemDot path={stmt.node.path} what="this action" />
    <button class="del" aria-label="Delete action" title="Delete" disabled={ctx.readOnly} onclick={() => ctx.remove(stmt.node, "action")}><Icon name="close" size={13} /></button>
  </div>
{/snippet}

{#snippet actions(items: readonly { stmt: StmtView; index: number }[])}
  <div class="actions" role="list">
    {#each items as it (it.stmt.node.path)}
      {@render actionRow(it.stmt, it.index)}
    {/each}
  </div>
{/snippet}

{#snippet condChips(conds: string[], words: readonly string[] | undefined, save: (next: string[]) => Promise<string | null>, removable: boolean, lead: string)}
  <div class="conds">
    {#each conds as c, i (i + c)}
      <div class="cond">
        <Step
          {ctx}
          what="condition"
          value={c}
          display={sheetPrefs.showCode ? null : condWords(words, conds, i, i === 0 ? lead : "and")}
          title="Change this condition"
          help={STEP_HELP.condition}
          topic="condition"
          {place}
          onCommit={(src) => save(conds.map((x, j) => (j === i ? src : x)))}
        />
        {#if removable || conds.length > 1}
          <button class="del" aria-label="Delete condition" title="Delete" disabled={ctx.readOnly} onclick={() => save(conds.filter((_, j) => j !== i))}><Icon name="close" size={13} /></button>
        {/if}
      </div>
    {/each}
    {#if !ctx.readOnly}
      <Step {ctx} what="condition" title="Add a condition" help={STEP_HELP.condition} topic="condition" {place} class="quiet" onCommit={(src) => save([...conds, src])}>+ condition</Step>
    {/if}
  </div>
{/snippet}

<div
  class="row {kind}"
  role="group"
  class:selected={ctx.selected === holder.path}
  style:--depth={depth}
  data-path={holder.path}
  draggable={dragNode && canDrag ? true : undefined}
  ondragstart={dragNode ? (e) => dragStart(e, dragNode.node, dragNode.slot) : undefined}
  ondragend={dragEnd}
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
          <LookIcon look={{ icon: b.kind === "else" ? "branch" : "question", tone: "check" }} size={22} />
          {#if b.kind === "else"}
            <span class="kw">Otherwise</span>
          {:else}
            {@render condChips(splitConditions(b.condSrc ?? ""), b.condWords, (next) => setBranchConds(b, next), b.kind === "else_when", b.kind === "when" ? "If" : "Or if")}
          {/if}
          <span class="tools">
            {#if k === 0}
              <button class="icon del" aria-label="Delete sub-event" title="Delete" disabled={ctx.readOnly} onclick={() => ctx.remove(sub.node, "sub-event")}><Icon name="close" size={13} /></button>
            {:else}
              <button class="icon del" aria-label="Delete branch" title="Delete" disabled={ctx.readOnly} onclick={() => ctx.remove(b.node, "branch")}><Icon name="close" size={13} /></button>
            {/if}
          </span>
        </div>
      {/snippet}
      <SheetBlock
        {ctx}
        holder={b.node}
        body={b.body}
        depth={depth + 1}
        head={branchHead}
        kind="branch {b.kind}"
        place={within(b)}
        dragNode={k === 0 ? { node: sub.node, slot: { holder, index: seg.index } } : undefined}
      />
    {/each}
    {#if !ctx.readOnly}
      <div class="row more-row" style:--depth={depth + 1}>
        <div class="cond-cell">
          <Step {ctx} what="condition" title="Or if…" help={STEP_HELP.sub} topic="sub-event" {place} class="quiet" onCommit={(src) => ctx.run({ kind: "add_branch", node: sub.node, condSrc: src })}>+ Or if…</Step>
          {#if !hasElse}
            <button class="add quiet" onclick={() => ctx.run({ kind: "add_branch", node: sub.node, condSrc: null })}>+ Otherwise</button>
          {/if}
        </div>
        <div class="act-cell"></div>
      </div>
    {/if}
  {:else if seg.stmt.kind === "match"}
    {@const m = seg.stmt}
    {@const ask = askSource(m)}
    {@const arms = m.arms ?? []}
    <div
      class="row match"
      style:--depth={depth + 1}
      data-path={m.node.path}
      draggable={canDrag}
      role="group"
      ondragstart={(e) => dragStart(e, m.node, { holder, index: seg.index })}
      ondragend={dragEnd}
    >
      <div class="cond-cell">
        <ProblemDot path={m.node.path} what="this block" />
        <div class="head">
          <LookIcon look={ask ? actionLook(ask) : { icon: "branch", tone: "check" }} size={22} />
          {#if ask}
            <Step
              {ctx}
              what="action"
              label="Question"
              value={ask}
              display={sheetPrefs.showCode ? (m.head ?? "") : describeHead(m.head ?? "", ctx.view)}
              title="Change this question"
              help="What to ask for. The rows below say what happens with the answer."
              topic="ask"
              {place}
              onCommit={(src) => ctx.run({ kind: "replace_stmt", node: m.node, stmtSrc: src })}
            />
          {:else}
            <span class="kw" title={m.head}>{describeHead(m.head ?? "", ctx.view)}</span>
          {/if}
          <span class="tools">
            <button class="icon del" aria-label="Delete match" title="Delete" disabled={ctx.readOnly} onclick={() => ctx.remove(m.node, "question")}><Icon name="close" size={13} /></button>
          </span>
        </div>
      </div>
      <div class="act-cell"><span class="muted">{ask ? "Waits for the answer, then…" : "Then…"}</span></div>
    </div>
    {#each arms as arm, k (arm.node.path)}
      {#snippet armHead()}
        <div class="head">
          <LookIcon look={isErr(arm.condSrc) ? { icon: "warning", tone: "time" } : { icon: "check", tone: "check" }} size={22} />
          <InlineEdit
            value={arm.condSrc ?? ""}
            label="Pattern"
            readOnly={ctx.readOnly}
            chip="pattern"
            display={sheetPrefs.showCode ? null : describePattern(arm.condSrc ?? "", arms.slice(0, k).some((a) => isErr(a.condSrc)))}
            suggest={(d, at) => suggestIn(ctx.view, { before: ctx.text.slice(0, arm.span.from) }, d, at)}
            onCommit={(src) => ctx.run({ kind: "set_condition", node: arm.node, condSrc: src })}
          />
          <span class="tools">
            <button class="icon del" aria-label="Delete arm" title="Delete" disabled={ctx.readOnly} onclick={() => ctx.remove(arm.node, "answer")}><Icon name="close" size={13} /></button>
          </span>
        </div>
      {/snippet}
      <SheetBlock {ctx} holder={arm.node} body={arm.body} depth={depth + 2} head={armHead} kind="arm" place={within(arm, arm.condSrc)} />
    {/each}
    {#if !ctx.readOnly}
      <div class="row more-row" style:--depth={depth + 2}>
        <div class="cond-cell">
          <InlineEdit
            value=""
            label="New arm pattern"
            placeholder="+ Another answer"
            chip="add quiet"
            suggest={(d, at) => suggestIn(ctx.view, { before: ctx.text.slice(0, m.span.to).replace(/\}\s*$/, "") }, d, at)}
            onCommit={(src) => ctx.run({ kind: "add_branch", node: m.node, condSrc: src })}
          />
        </div>
        <div class="act-cell"></div>
      </div>
    {/if}
  {:else if seg.stmt.kind === "for"}
    {@const f = seg.stmt}
    {#snippet forHead()}
      <div class="head">
        <LookIcon look={{ icon: "loop", tone: "flow" }} size={22} />
        <span class="kw" title={f.head}>{describeHead(f.head ?? "", ctx.view)}</span>
        <span class="tools">
          <button class="icon del" aria-label="Delete loop" title="Delete" disabled={ctx.readOnly} onclick={() => ctx.remove(f.node, "loop")}><Icon name="close" size={13} /></button>
        </span>
      </div>
    {/snippet}
    <SheetBlock {ctx} holder={f.node} body={f.body ?? []} depth={depth + 1} head={forHead} kind="loop" place={within(f)} dragNode={{ node: f.node, slot: { holder, index: seg.index } }} />
  {/if}
{/each}

<div
  class="row add-row"
  class:always={depth === 0 || body.length === 0 || adding || addingSub}
  class:nested={depth > 0}
  class:after={segs.at(-1)?.kind === "compound"}
  class:drop-before={isDropAt(body.length)}
  style:--depth={depth}
  role="group"
  aria-label="Add to block"
  ondragover={dragOverEnd}
  ondrop={dropHere}
>
  <div class="cond-cell">{#if depth === 0 && segs.at(-1)?.kind === "compound"}<span class="muted">then</span>{/if}</div>
  <div class="act-cell">
    {#if !ctx.readOnly}
      <Step {ctx} what="action" title="Add an action" help={STEP_HELP.action} topic="action" {place} bind:open={adding} onCommit={(src) => insert(body.length, src)}>+ Action</Step>
      <Step
        {ctx}
        what="condition"
        title="Add a sub-event"
        help={STEP_HELP.sub}
        topic="sub-event"
        {place}
        class="quiet"
        bind:open={addingSub}
        onCommit={async (src) => {
          const at = body.length;
          const err = await insert(at, `when ${src.trim()} {}`);
          if (!err) newSub = at;
          return err;
        }}>+ Sub-event</Step>
    {/if}
  </div>
</div>
