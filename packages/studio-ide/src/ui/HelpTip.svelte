<script lang="ts">
  import { tr } from "../i18n/index.js";

  /**
   * A "?" next to a setting (A-33): hover shows the descriptor's help as a tooltip; click or
   * Enter shows it in place (and screen readers announce it). Escape or leaving hides it.
   */
  interface Props {
    text: string;
    /** What the help is about, for the button's name (`text`, `auto_advance`). */
    topic: string;
  }

  let { text, topic }: Props = $props();
  const uid = $props.id();
  let open = $state(false);

  function toggle(e: MouseEvent): void {
    // Inside a <label>: keep the click from focusing the input.
    e.preventDefault();
    e.stopPropagation();
    open = !open;
  }

  function onKeydown(e: KeyboardEvent): void {
    if (e.key === "Escape" && open) {
      e.stopPropagation();
      open = false;
    }
  }
</script>

<span class="help-tip">
  <button
    type="button"
    class="help-btn"
    aria-label={tr("What is {1}?", topic)}
    aria-expanded={open}
    aria-controls={uid}
    title={text}
    onclick={toggle}
    onkeydown={onKeydown}
    onblur={() => (open = false)}
  >?</button>
  <span id={uid} class="help-pop" role="status" hidden={!open}>{open ? text : ""}</span>
</span>
