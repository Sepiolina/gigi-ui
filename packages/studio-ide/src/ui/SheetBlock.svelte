<script lang="ts">
  import { tr } from "../i18n/index.js";
  import type { Snippet } from "svelte";
  import type { BranchView, NodeRef, StmtView } from "@gembarq/ir-types/edit";
  import { armBody, copyable, isProblem, openAnswers, sentValues, withAnswer, withSteps } from "../model/answers.js";
  import { actionParts, describeAction, describeHead, describePattern, partKind, withoutIf } from "../model/catalog.js";
  import { insideBlock, suggestIn, type FieldPlace } from "../model/complete.js";
  import { actionLook, countActions } from "../model/look.js";
  import { condWords, joinConditions, segments, splitConditions, type StmtSlot } from "../model/sheet.js";
  import AnswerPanel from "./AnswerPanel.svelte";
  import Icon from "./Icon.svelte";
  import InlineEdit from "./InlineEdit.svelte";
  import LookIcon from "./LookIcon.svelte";
  import ProblemDot from "./ProblemDot.svelte";
  import { getProblemsCtx } from "./problems-ctx.js";
  import SheetBlock from "./SheetBlock.svelte";
  import { alertCall, alertMessage } from "../model/alerts.js";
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
    /** A right-click on the first row (A-67); without it the event's own menu opens. */
    onMenu?: ((e: MouseEvent) => void) | undefined;
  }

  let { ctx, holder, body, depth, head, dragNode, kind, place, onMenu }: Props = $props();

  const segs = $derived(segments(body));
  const first = $derived(segs[0]?.kind === "actions" ? segs[0] : null);
  const rest = $derived(first ? segs.slice(1) : segs);
  const canDrag = $derived(!ctx.readOnly && !ctx.editing);

  let addRow = $state<HTMLElement | undefined>(undefined);
  let adding = $state(false);
  let addingSub = $state(false);
  /** Index of a sub-event just added here: its own "+ Action" list opens next. */
  let newSub = $state<number | null>(null);

  $effect(() => {
    if (ctx.openIn !== holder.path) return;
    ctx.openIn = null;
    adding = true;
    // The question belongs next to its block, so bring the block into view first.
    queueMicrotask(() => addRow?.scrollIntoView?.({ block: "nearest" }));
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

  /** The menu of a step, or of a block with steps in it, that stands at `index` of this list (A-67). */
  function stepMenu(e: MouseEvent, step: StmtView, index: number, what: string, title: string): void {
    const row = e.currentTarget as HTMLElement;
    const change = row.querySelector<HTMLElement>('.chip[aria-haspopup="dialog"]');
    const off = ctx.readOnly;
    const src = ctx.text.slice(step.span.from, step.span.to);
    const vis = /^(\w+)\.(show|hide)\(\s*\)$/.exec(src.trim());
    const to = (i: number) => () => void ctx.run({ kind: "move_node", node: step.node, newParent: holder, index: i });
    ctx.menu(e, title, [
      vis && {
        label: vis[2] === "show" ? tr("Switch to Hide") : tr("Switch to Show"),
        icon: vis[2] === "show" ? "eye-off" : "eye",
        disabled: off,
        run: () => void ctx.run({ kind: "replace_stmt", node: step.node, stmtSrc: `${vis[1]!}.${vis[2] === "show" ? "hide" : "show"}()` }),
      },
      change && { label: tr("Change…"), icon: "pencil", disabled: off, run: () => change.click() },
      // A name can be given once, so a step that gives one cannot stand there twice.
      { label: tr("Make a copy"), icon: "copy", disabled: off || /^let\s/.test(src), run: () => void insert(index + 1, src) },
      { label: tr("Move up"), icon: "arrow-up", disabled: off || index === 0, run: to(index - 1) },
      { label: tr("Move down"), icon: "arrow-down", disabled: off || index === body.length - 1, run: to(index + 1) },
      "line",
      ctx.reveal && { label: tr("Show in the code"), icon: "code", run: () => ctx.reveal?.(step.span) },
      "line",
      { label: tr("Delete {1}", what), icon: "trash", danger: true, disabled: off, run: () => void ctx.remove(step.node, what) },
    ]);
  }

  /** The menu of an "Or if", an "Otherwise" or an answer: it can only go, or be looked at. */
  function branchMenu(e: MouseEvent, b: BranchView, what: string, title: string): void {
    ctx.menu(e, title, [
      ctx.reveal && { label: tr("Show in the code"), icon: "code", run: () => ctx.reveal?.(b.span) },
      "line",
      { label: tr("Delete {1}", what), icon: "trash", danger: true, disabled: ctx.readOnly, run: () => void ctx.remove(b.node, what) },
    ]);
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
    if (src === null && b.kind === "when") return tr("A sub-event needs at least one condition");
    return ctx.run({ kind: "set_condition", node: b.node, condSrc: src });
  }

  /** The whole text of an "ask and wait" block, if its question can be changed in a form. */
  function askSource(m: StmtView): string | null {
    return /^match\s+await\s+\w+\.\w+\(/.test(m.head ?? "") ? ctx.text.slice(m.span.from, m.span.to) : null;
  }

  const kindOf = (name: string): string | undefined => partKind(ctx.view, ctx.station, name);
  // --- Answers of a question (A-50) ---------------------------------------------------------------
  const problems = getProblemsCtx();
  const ran = (path: string): boolean => ctx.ran?.nodes.has(path) ?? false;

  /** Questions whose problem rows the author opened or folded; others fold from two rows on. */
  let shownProblems = $state<Record<string, boolean>>({});
  const askKey = (m: StmtView): string => (m.head ?? "").split("(")[0]!;

  /** Whether `arms` may fold: not while one has a mistake to fix or is selected. */
  function foldsProblems(m: StmtView): boolean {
    const errs = (m.arms ?? []).filter((a) => isProblem(a.condSrc));
    if (errs.length === 0) return false;
    const under = (p: string): boolean => errs.some((a) => p === a.node.path || p.startsWith(`${a.node.path}/`));
    if ([...(problems?.placed.byPath.keys() ?? [])].some(under) || (ctx.selected !== null && under(ctx.selected)) || (ctx.openIn !== null && under(ctx.openIn))) return false;
    return !(shownProblems[askKey(m)] ?? errs.length < 2);
  }

  const patternWords = (arms: readonly BranchView[], k: number, head = ""): string => describePattern(arms[k]!.condSrc ?? "", arms.slice(0, k).some((a) => isProblem(a.condSrc)), head) ?? arms[k]!.condSrc ?? "";

  /** The rows that `pattern` can do the same as, in words. */
  function sameAs(m: StmtView, pattern: string, but?: BranchView): { label: string; body: string }[] {
    const arms = m.arms ?? [];
    return copyable(ctx.text, arms.filter((a) => a !== but), pattern).map((a) => {
      const n = countActions(a.body);
      return { label: n === 1 ? tr("“{1}” (1 action)", patternWords(arms, arms.indexOf(a), m.head ?? "")) : tr("“{1}” ({2} actions)", patternWords(arms, arms.indexOf(a), m.head ?? ""), n), body: armBody(ctx.text, a) };
    });
  }

  /** The open panel: a new answer for a question, or other steps for one of its rows. */
  let answering = $state.raw<{ readonly match: string; readonly arm: string | null; readonly anchor: HTMLElement } | null>(null);

  async function addAnswer(m: StmtView, pattern: string, body: string): Promise<string | null> {
    const next = withAnswer(ctx.text, m, pattern, body);
    const err = await ctx.run({ kind: "replace_stmt", node: m.node, stmtSrc: next.src });
    if (!err) {
      if (isProblem(pattern)) shownProblems[askKey(m)] = true;
      if (!body) ctx.openIn = `${m.node.path}/arm/${next.index}`;
    }
    return err;
  }
</script>

{#snippet ranMark(path: string)}
  {#if ran(path)}<span class="ran-mark" role="img" aria-label={tr("Ran")} title={tr("Ran the last time this event happened in Preview")}><Icon name="check" size={12} /></span>{/if}
{/snippet}

{#snippet actionRow(stmt: StmtView, index: number)}
  <div
    class="action"
    class:ran={ran(stmt.node.path)}
    class:drop-before={isDropAt(index)}
    data-path={stmt.node.path}
    draggable={canDrag}
    role="listitem"
    oncontextmenu={(e) => stepMenu(e, stmt, index, "action", describeAction(stmt.src ?? "", kindOf) ?? tr("This action"))}
    ondragstart={(e) => dragStart(e, stmt.node, { holder, index })}
    ondragover={(e) => dragOver(e, index)}
    ondrop={dropHere}
    ondragend={dragEnd}
  >
    <span class="grip" aria-hidden="true" title={tr("Drag to move")}><Icon name="grip" size={14} /></span>
    <LookIcon look={actionLook(stmt.src ?? "")} />
    <Step
      {ctx}
      what="action"
      value={stmt.src ?? ""}
      display={sheetPrefs.showCode ? null : actionParts(stmt.src ?? "", kindOf)}
      title={tr("Change this action")}
      help={STEP_HELP.action}
      topic="action"
      {place}
      onCommit={(src) => ctx.run({ kind: "replace_stmt", node: stmt.node, stmtSrc: src })}
    />
    {@render ranMark(stmt.node.path)}
    <ProblemDot path={stmt.node.path} what={tr("this action")} />
    <button class="del" aria-label={tr("Delete action")} title={tr("Delete")} disabled={ctx.readOnly} onclick={() => ctx.remove(stmt.node, tr("action"))}><Icon name="close" size={13} /></button>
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
          display={sheetPrefs.showCode ? null : condWords(words, conds, i, i === 0 ? lead : tr("and"))}
          title={tr("Change this condition")}
          help={STEP_HELP.condition}
          topic="condition"
          {place}
          onCommit={(src) => save(conds.map((x, j) => (j === i ? src : x)))}
        />
        {#if removable || conds.length > 1}
          <button class="del" aria-label={tr("Delete condition")} title={tr("Delete")} disabled={ctx.readOnly} onclick={() => save(conds.filter((_, j) => j !== i))}><Icon name="close" size={13} /></button>
        {/if}
      </div>
    {/each}
    {#if !ctx.readOnly}
      <Step {ctx} what="condition" title={tr("Add a condition")} help={STEP_HELP.condition} topic="condition" {place} class="quiet" onCommit={(src) => save([...conds, src])}>{tr("+ condition")}</Step>
    {/if}
  </div>
{/snippet}

<div
  class="row {kind}"
  role="group"
  class:selected={ctx.selected === holder.path}
  class:ran={ran(holder.path)}
  style:--depth={depth}
  data-path={holder.path}
  draggable={dragNode && canDrag ? true : undefined}
  oncontextmenu={onMenu}
  ondragstart={dragNode ? (e) => dragStart(e, dragNode.node, dragNode.slot) : undefined}
  ondragend={dragEnd}
>
  <div class="cond-cell"><ProblemDot path={holder.path} what={kind === "event-head" ? tr("this event") : tr("this block")} />{@render head()}</div>
  <div class="act-cell">
    {#if first}{@render actions(first.items)}{/if}
  </div>
</div>

{#each rest as seg (seg.kind === "compound" ? seg.stmt.node.path : `a${seg.items[0]?.index}`)}
  {#if seg.kind === "actions"}
    <div class="row then" style:--depth={depth}>
      <div class="cond-cell"><span class="muted">{tr("then")}</span></div>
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
            <span class="kw">{tr("Otherwise")}</span>
          {:else}
            {@render condChips(splitConditions(b.condSrc ?? ""), b.condWords, (next) => setBranchConds(b, next), b.kind === "else_when", b.kind === "when" ? tr("If") : tr("Or if"))}
          {/if}
          <span class="tools">
            {@render ranMark(b.node.path)}
            {#if k === 0}
              <button class="icon del" aria-label={tr("Delete sub-event")} title={tr("Delete")} disabled={ctx.readOnly} onclick={() => ctx.remove(sub.node, tr("sub-event"))}><Icon name="close" size={13} /></button>
            {:else}
              <button class="icon del" aria-label={tr("Delete branch")} title={tr("Delete")} disabled={ctx.readOnly} onclick={() => ctx.remove(b.node, tr("branch"))}><Icon name="close" size={13} /></button>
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
        onMenu={(e) => {
          const words = b.kind === "else" ? tr("Otherwise") : k === 0 ? tr("If…") : tr("Or if…");
          if (k === 0) stepMenu(e, sub, seg.index, "sub-event", words);
          else branchMenu(e, b, "branch", words);
        }}
      />
    {/each}
    {#if !ctx.readOnly}
      <div class="row more-row" style:--depth={depth + 1}>
        <div class="cond-cell">
          <Step {ctx} what="condition" title={tr("Or if…")} help={STEP_HELP.sub} topic="sub-event" {place} class="quiet" onCommit={(src) => ctx.run({ kind: "add_branch", node: sub.node, condSrc: src })}>{tr("+ Or if…")}</Step>
          {#if !hasElse}
            <button class="add quiet" onclick={() => ctx.run({ kind: "add_branch", node: sub.node, condSrc: null })}>{tr("+ Otherwise")}</button>
          {/if}
        </div>
        <div class="act-cell"></div>
      </div>
    {/if}
  {:else if seg.stmt.kind === "match"}
    {@const m = seg.stmt}
    {@const ask = askSource(m)}
    {@const arms = m.arms ?? []}
    {@const popup = alertCall(m.head ?? "")}
    {@const sent = popup ? null : sentValues(m.head ?? "", ctx.view, ctx.station)}
    {@const folded = foldsProblems(m)}
    {@const errs = arms.filter((a) => isProblem(a.condSrc))}
    {@const choices = openAnswers(m.head ?? "", arms, ctx.view, ctx.station)}
    <div
      class="row match"
      class:ran={ran(m.node.path)}
      style:--depth={depth + 1}
      data-path={m.node.path}
      draggable={canDrag}
      role="group"
      oncontextmenu={(e) => stepMenu(e, m, seg.index, "question", describeHead(m.head ?? "", ctx.view))}
      ondragstart={(e) => dragStart(e, m.node, { holder, index: seg.index })}
      ondragend={dragEnd}
    >
      <div class="cond-cell">
        <ProblemDot path={m.node.path} what={tr("this block")} />
        <div class="head">
          <LookIcon look={ask ? actionLook(ask) : { icon: "branch", tone: "check" }} size={22} />
          {#if ask}
            <Step
              {ctx}
              what="action"
              label={tr("Question")}
              value={ask}
              display={sheetPrefs.showCode ? (m.head ?? "") : describeHead(m.head ?? "", ctx.view)}
              title={tr("Change this question")}
              help={tr("What to ask for. The rows below say what happens with the answer.")}
              topic="ask"
              {place}
              onCommit={(src) => ctx.run({ kind: "replace_stmt", node: m.node, stmtSrc: src })}
            />
          {:else}
            <span class="kw" title={m.head}>{describeHead(m.head ?? "", ctx.view)}</span>
          {/if}
          <span class="tools">
            <button class="icon del" aria-label={tr("Delete match")} title={tr("Delete")} disabled={ctx.readOnly} onclick={() => ctx.remove(m.node, tr("question"))}><Icon name="close" size={13} /></button>
          </span>
        </div>
      </div>
      <div class="act-cell">
        {#if popup && alertMessage(popup)}
          <p class="sent"><span class="muted">{tr("Says")}</span> <b class="val">{alertMessage(popup)}</b></p>
        {/if}
        {#if sent?.length}
          <p class="sent"><span class="muted">{tr("Sends")}</span> {#each sent as v, i (i)}<span class="sent-value"><span class="muted">{v.name}:</span> <b class="val">{v.value}</b></span>{/each}</p>
        {/if}
        <span class="muted">{popup ? tr("Waits for a press, then…") : ask ? tr("Waits for the answer, then…") : tr("Then…")}</span>
      </div>
    </div>
    {#each arms as arm, k (arm.node.path)}
      {#if arm === errs[0] && errs.length > 1}
        {@const hit = errs.find((a) => ran(a.node.path))}
        <div class="row problems-row" class:ran={folded && hit !== undefined} style:--depth={depth + 2}>
          <div class="cond-cell">
            <button class="problems-fold" aria-expanded={!folded} onclick={() => (shownProblems[askKey(m)] = folded)}>
              <Icon name={folded ? "chevron-right" : "chevron-down"} size={14} />
              <LookIcon look={{ icon: "warning", tone: "time" }} size={22} />
              <span>{tr("If something goes wrong")} <span class="muted">{tr("({1} rows)", errs.length)}</span></span>
            </button>
          </div>
          <div class="act-cell">
            {#if folded}
              <span class="muted problems-list">{errs.map((a) => withoutIf(patternWords(arms, arms.indexOf(a)))).join(" · ")}</span>
              {#if hit}<span class="ran-note"><Icon name="check" size={12} /> {tr("Last time: {1}", withoutIf(patternWords(arms, arms.indexOf(hit))))}</span>{/if}
            {/if}
          </div>
        </div>
      {/if}
      {#snippet armHead()}
        <div class="head">
          <LookIcon look={isProblem(arm.condSrc) ? { icon: "warning", tone: "time" } : { icon: "check", tone: "check" }} size={22} />
          <InlineEdit
            value={arm.condSrc ?? ""}
            label={tr("Pattern")}
            readOnly={ctx.readOnly}
            chip="pattern"
            display={sheetPrefs.showCode ? null : describePattern(arm.condSrc ?? "", arms.slice(0, k).some((a) => isProblem(a.condSrc)), m.head ?? "")}
            suggest={(d, at) => suggestIn(ctx.view, { before: ctx.text.slice(0, arm.span.from) }, d, at)}
            onCommit={(src) => ctx.run({ kind: "set_condition", node: arm.node, condSrc: src })}
          />
          <span class="tools">
            {@render ranMark(arm.node.path)}
            {#if ask && !ctx.readOnly && isProblem(arm.condSrc) && sameAs(m, arm.condSrc ?? "", arm).length}
              <button class="icon" aria-label={tr("Do the same as another answer")} title={tr("Do the same as…")} aria-haspopup="dialog" onclick={(e) => (answering = { match: m.node.path, arm: arm.node.path, anchor: e.currentTarget })}><Icon name="copy" size={13} /></button>
            {/if}
            <button class="icon del" aria-label={tr("Delete arm")} title={tr("Delete")} disabled={ctx.readOnly} onclick={() => ctx.remove(arm.node, tr("answer"))}><Icon name="close" size={13} /></button>
          </span>
        </div>
      {/snippet}
      {#if !folded || !isProblem(arm.condSrc)}
        <SheetBlock {ctx} holder={arm.node} body={arm.body} depth={depth + 2} head={armHead} kind="arm" place={within(arm, arm.condSrc)} onMenu={(e) => branchMenu(e, arm, "answer", patternWords(arms, k))} />
      {/if}
    {/each}
    <!-- Every button of a popup has its row: nothing else can be answered. -->
    {#if !ctx.readOnly && (!popup || choices.length)}
      <div class="row more-row" style:--depth={depth + 2}>
        <div class="cond-cell">
          {#if choices.length}
            <button class="add quiet" aria-haspopup="dialog" onclick={(e) => (answering = answering ? null : { match: m.node.path, arm: null, anchor: e.currentTarget })}>{tr("+ Another answer")}</button>
          {/if}
          <InlineEdit
            value=""
            label={tr("New arm pattern")}
            placeholder={choices.length ? tr("Write one as code") : tr("+ Another answer")}
            chip="add quiet"
            suggest={(d, at) => suggestIn(ctx.view, { before: ctx.text.slice(0, m.span.to).replace(/\}\s*$/, "") }, d, at)}
            onCommit={(src) => ctx.run({ kind: "add_branch", node: m.node, condSrc: src })}
          />
        </div>
        <div class="act-cell"></div>
      </div>
    {/if}
    {#if answering && answering.match === m.node.path}
      {@const open = answering}
      {@const target = arms.find((a) => a.node.path === open.arm)}
      <AnswerPanel
        choices={target ? null : choices}
        pattern={target?.condSrc ?? ""}
        sameAs={(p) => sameAs(m, p, target)}
        anchor={() => answering?.anchor}
        onPick={(p, body) => (target ? ctx.run({ kind: "replace_stmt", node: m.node, stmtSrc: withSteps(ctx.text, m, target, body) }) : addAnswer(m, p, body))}
        onClose={() => {
          const from = answering?.anchor;
          answering = null;
          if (from?.isConnected) from.focus({ preventScroll: true });
        }}
      />
    {/if}
  {:else if seg.stmt.kind === "for"}
    {@const f = seg.stmt}
    {#snippet forHead()}
      <div class="head">
        <LookIcon look={{ icon: "loop", tone: "flow" }} size={22} />
        <span class="kw" title={f.head}>{describeHead(f.head ?? "", ctx.view)}</span>
        <span class="tools">
          <button class="icon del" aria-label={tr("Delete loop")} title={tr("Delete")} disabled={ctx.readOnly} onclick={() => ctx.remove(f.node, tr("loop"))}><Icon name="close" size={13} /></button>
        </span>
      </div>
    {/snippet}
    <SheetBlock {ctx} holder={f.node} body={f.body ?? []} depth={depth + 1} head={forHead} kind="loop" place={within(f)} dragNode={{ node: f.node, slot: { holder, index: seg.index } }} onMenu={(e) => stepMenu(e, f, seg.index, "loop", describeHead(f.head ?? "", ctx.view))} />
  {/if}
{/each}

<div
  bind:this={addRow}
  class="row add-row"
  class:always={depth === 0 || body.length === 0 || adding || addingSub}
  class:nested={depth > 0}
  class:after={segs.at(-1)?.kind === "compound"}
  class:drop-before={isDropAt(body.length)}
  style:--depth={depth}
  role="group"
  aria-label={tr("Add to block")}
  ondragover={dragOverEnd}
  ondrop={dropHere}
>
  <div class="cond-cell">{#if depth === 0 && segs.at(-1)?.kind === "compound"}<span class="muted">{tr("then")}</span>{/if}</div>
  <div class="act-cell">
    {#if !ctx.readOnly}
      <Step {ctx} what="action" title={tr("Add an action")} help={STEP_HELP.action} topic="action" {place} bind:open={adding} onCommit={(src) => insert(body.length, src)}>{tr("+ Action")}</Step>
      <Step
        {ctx}
        what="condition"
        title={tr("Add a sub-event")}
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
        }}>{tr("+ Sub-event")}</Step>
    {/if}
  </div>
</div>
