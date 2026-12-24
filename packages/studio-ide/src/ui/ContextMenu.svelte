<script lang="ts">
  /** The menu a right-click opens (A-67): at the pointer, inside the window, one row marked at a time. */
  import { tidyEntries, type MenuItem, type OpenMenu } from "./context-menu.js";
  import Icon from "./Icon.svelte";
  import { leave } from "./motion.js";
  import { menu as menuKeys } from "./overlays.js";

  interface Props {
    menu: OpenMenu;
    onClose: () => void;
  }

  let { menu, onClose }: Props = $props();
  const rows = $derived(tidyEntries(menu.entries));

  function close(refocus: boolean): void {
    const { on } = menu;
    onClose();
    if (refocus && on?.isConnected) on.focus({ preventScroll: true });
  }

  function choose(item: MenuItem): void {
    // The focus goes back first: what the row does may move it on (a form, a name to change).
    close(true);
    item.run();
  }

  /** Puts the menu into the top layer at the pointer, on whichever side of it there is room. */
  function atPointer(node: HTMLElement, at: OpenMenu): { destroy(): void } {
    node.setAttribute("popover", "manual");
    try {
      node.showPopover?.();
    } catch {
      // Not connected yet, or already open.
    }
    const margin = 8;
    const w = node.offsetWidth;
    const h = node.offsetHeight;
    const left = at.x + w + margin > window.innerWidth ? at.x - w : at.x;
    const top = at.y + h + margin > window.innerHeight ? at.y - h : at.y;
    node.style.left = `${Math.max(margin, left)}px`;
    node.style.top = `${Math.max(margin, Math.min(top, window.innerHeight - h - margin))}px`;
    at.on?.setAttribute("data-menu-open", "");

    const away = (e: Event): void => {
      if (!(e.target instanceof Node) || !node.contains(e.target)) close(false);
    };
    const gone = (): void => close(false);
    document.addEventListener("pointerdown", away, true);
    document.addEventListener("wheel", away, { capture: true, passive: true });
    window.addEventListener("resize", gone);
    window.addEventListener("blur", gone);
    return {
      destroy() {
        at.on?.removeAttribute("data-menu-open");
        document.removeEventListener("pointerdown", away, true);
        document.removeEventListener("wheel", away, true);
        window.removeEventListener("resize", gone);
        window.removeEventListener("blur", gone);
      },
    };
  }
</script>

{#key menu}
  <div
    class="context-menu"
    role="menu"
    aria-label={menu.title}
    tabindex="-1"
    use:atPointer={menu}
    use:menuKeys={{ onClose: close }}
    oncontextmenu={(e) => {
      e.preventDefault();
      e.stopPropagation();
    }}
    out:leave
  >
    <p class="context-title" aria-hidden="true">{menu.title}</p>
    {#each rows as r, i (i)}
      {#if r === "line"}
        <hr />
      {:else}
        <button role="menuitem" tabindex="-1" class:danger={r.danger} disabled={r.disabled} onclick={() => choose(r)}><Icon name={r.icon} size={15} /><span>{r.label}</span>{#if r.keys}<kbd>{r.keys}</kbd>{/if}</button>
      {/if}
    {/each}
  </div>
{/key}
