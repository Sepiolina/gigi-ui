<script lang="ts">
  import { tr } from "../i18n/index.js";
  import { edgePath, labelSvg, shapePath, type DiagramLayout, type PlacedNode } from "../model/diagram-layout.js";

  /**
   * Draws a laid-out diagram (A-35). Boxes are buttons: click selects, double-click (or Enter
   * twice) opens the source. Boxes that hold others get a fold button. Zoom is a factor the
   * pane controls; the canvas scrolls and can be dragged.
   */
  interface Props {
    layout: DiagramLayout;
    title: string;
    zoom: number;
    selected: string | null;
    /** Group ids that are folded, and groups that can fold. */
    folded: ReadonlySet<string>;
    groups: ReadonlySet<string>;
    problems: ReadonlyMap<string, "error" | "warning">;
    onSelect: (n: PlacedNode) => void;
    onOpen: (n: PlacedNode) => void;
    onToggle: (id: string) => void;
    onZoom?: (factor: number, at?: { x: number; y: number }) => void;
    viewport?: HTMLElement | undefined;
  }

  let { layout, title, zoom, selected, folded, groups, problems, onSelect, onOpen, onToggle, onZoom, viewport = $bindable() }: Props = $props();
  const uid = $props.id();

  const SHAPE_WORDS: Record<string, string> = $derived({
    start: tr("Start"),
    end: tr("End"),
    screen: tr("Screen"),
    event: tr("Trigger"),
    move: tr("Trigger"),
    action: tr("Action"),
    call: tr("API call"),
    decision: tr("Decision"),
    loop: tr("Loop"),
    goto: tr("Go to screen"),
    state: tr("State"),
    field: tr("Input"),
    note: tr("Note"),
  });

  function nodeLabel(n: PlacedNode): string {
    const parts = [`${SHAPE_WORDS[n.shape] ?? n.shape}: ${n.label}`];
    const p = problems.get(n.id);
    if (p) parts.push(p === "error" ? tr("has an error") : tr("has a warning"));
    if (folded.has(n.id)) parts.push(tr("{1} steps folded", n.hidden));
    return parts.join(", ");
  }

  // Lane names stay at the left edge while a wide swimlane scrolls sideways.
  let scrollX = $state(0);
  const laneShift = $derived(Math.max(0, Math.min(scrollX / zoom, layout.width - layout.gutter)));

  // Drag to pan.
  let drag: { x: number; y: number; left: number; top: number } | null = null;
  function onPointerDown(e: PointerEvent): void {
    if (e.button !== 0 || (e.target as Element).closest(".dg-node, .dg-fold") || !viewport) return;
    drag = { x: e.clientX, y: e.clientY, left: viewport.scrollLeft, top: viewport.scrollTop };
    viewport.setPointerCapture?.(e.pointerId);
  }
  function onPointerMove(e: PointerEvent): void {
    if (!drag || !viewport) return;
    viewport.scrollLeft = drag.left - (e.clientX - drag.x);
    viewport.scrollTop = drag.top - (e.clientY - drag.y);
  }
  function onPointerUp(): void {
    drag = null;
  }
  function onWheel(e: WheelEvent): void {
    if (!(e.ctrlKey || e.metaKey) || !onZoom || !viewport) return;
    e.preventDefault();
    const r = viewport.getBoundingClientRect();
    onZoom(e.deltaY < 0 ? 1.1 : 1 / 1.1, { x: e.clientX - r.left, y: e.clientY - r.top });
  }

  function onNodeKey(e: KeyboardEvent, n: PlacedNode): void {
    if (e.key === "Enter") {
      e.preventDefault();
      if (selected === n.id) onOpen(n);
      else onSelect(n);
    } else if (e.key === " ") {
      e.preventDefault();
      onSelect(n);
    } else if ((e.key === "-" || e.key === "+" || e.key === "=") && groups.has(n.id)) {
      e.preventDefault();
      const isFolded = folded.has(n.id);
      if ((e.key === "-") !== isFolded) onToggle(n.id);
    }
  }
</script>

<!-- svelte-ignore a11y_no_static_element_interactions -->
<div
  class="dg-viewport"
  bind:this={viewport}
  onpointerdown={onPointerDown}
  onpointermove={onPointerMove}
  onpointerup={onPointerUp}
  onpointercancel={onPointerUp}
  onwheel={onWheel}
  onscroll={() => (scrollX = viewport?.scrollLeft ?? 0)}
>
  <svg
    class="dg-svg"
    class:official={layout.official}
    role="group"
    aria-label={title}
    width={Math.ceil(layout.width * zoom)}
    height={Math.ceil(layout.height * zoom)}
    viewBox="0 0 {Math.ceil(layout.width)} {Math.ceil(layout.height)}"
  >
    <defs>
      <marker id="{uid}-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
        <path d="M0 0L10 5L0 10Z" class="dg-arrowhead" />
      </marker>
    </defs>
    {#each layout.lanes as lane, i (lane.id)}
      <g class="dg-lane" class:alt={i % 2 === 1}>
        <rect x="0" y={lane.y} width={layout.width} height={lane.h} />
        <line x1="0" x2={layout.width} y1={lane.y + lane.h} y2={lane.y + lane.h} />
        {#if i === 0}<line x1="0" x2={layout.width} y1={lane.y} y2={lane.y} />{/if}
      </g>
    {/each}
    {#each layout.edges as e, i (i)}
      <g class="dg-edge" class:dashed={e.dashed} class:hot={selected !== null && (e.from === selected || e.to === selected)}>
        <path d={edgePath(e.points, layout.official ? 0 : 6)} marker-end={e.plain ? undefined : `url(#${uid}-arrow)`} />
        {#if e.labelAt && e.label}
          <rect class="dg-edge-label-bg" x={e.labelAt.x} y={e.labelAt.y} width={e.labelAt.w} height={e.labelAt.h} rx="3" />
          <text class="dg-edge-label" x={e.labelAt.x + e.labelAt.w / 2} y={e.labelAt.y + e.labelAt.h - 4}>{e.label}</text>
        {/if}
      </g>
    {/each}
    {#each layout.nodes as n (n.id)}
      {@const problem = problems.get(n.id)}
      <g
        class="dg-node shape-{n.shape}"
        class:selected={selected === n.id}
        class:clickable={!!n.node}
        transform="translate({n.x} {n.y})"
        role="button"
        tabindex="0"
        aria-label={nodeLabel(n)}
        aria-pressed={selected === n.id}
        data-node={n.id}
        onclick={() => onSelect(n)}
        ondblclick={() => onOpen(n)}
        onkeydown={(e) => onNodeKey(e, n)}
      >
        <title>{n.detail ? `${n.label}\n\n${n.detail}` : n.label}</title>
        <path class="dg-shape" d={shapePath(n.shape, n.w, n.h, layout.official)} />
        {#each labelSvg(n, layout.official) as t, li (li)}
          <text x={t.x} y={t.y}>{t.text}</text>
        {/each}
        {#if problem}
          <circle class="dg-problem {problem}" cx="2" cy="2" r="5" />
        {/if}
      </g>
      {#if groups.has(n.id)}
        {@const isFolded = folded.has(n.id)}
        <g
          class="dg-fold"
          class:folded={isFolded}
          transform="translate({n.x + n.w - (isFolded ? 22 : 9)} {n.y - 9})"
          role="button"
          tabindex="-1"
          aria-label={isFolded ? tr("Unfold {1} ({2} steps)", n.label, n.hidden) : tr("Fold {1}", n.label)}
          onclick={(e) => {
            e.stopPropagation();
            onToggle(n.id);
          }}
          onkeydown={() => {}}
        >
          <title>{isFolded ? tr("Unfold ({1} steps hidden)", n.hidden) : tr("Fold the steps inside")}</title>
          {#if isFolded}
            <rect width="31" height="18" rx="9" />
            <text x="15.5" y="12.5">+{n.hidden}</text>
          {:else}
            <rect width="18" height="18" rx="9" />
            <path d="M5 9h8" />
          {/if}
        </g>
      {/if}
    {/each}
    {#if layout.lanes.length > 0}
      <g class="dg-lane-names" transform="translate({laneShift} 0)" aria-hidden="true">
        {#each layout.lanes as lane, i (lane.id)}
          <rect class:alt={i % 2 === 1} x="0" y={lane.y} width={layout.gutter} height={lane.h} />
          <line x1={layout.gutter} x2={layout.gutter} y1={lane.y} y2={lane.y + lane.h} />
          <text x="14" y={lane.y + lane.h / 2 + 4}>{lane.label}</text>
        {/each}
      </g>
    {/if}
  </svg>
</div>
