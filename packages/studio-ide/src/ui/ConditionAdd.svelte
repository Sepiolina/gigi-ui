<script lang="ts">
  import { fillTemplate, type PickItem } from "../model/catalog.js";
  import InlineEdit from "./InlineEdit.svelte";
  import Picker from "./Picker.svelte";

  /**
   * "+ condition" for an Event Sheet row (A-45): opens a list of ready-made conditions in plain
   * words, explains what a condition does, and falls back to typing one with an example. A
   * picked condition with a blank (`…`) opens in the text field with the cursor on the blank.
   */
  interface Props {
    /** Conditions to offer here (asked for when the list opens). */
    items: () => readonly PickItem[];
    /** Saves the condition source; resolves to an error message or `null`. */
    onCommit: (src: string) => Promise<string | null>;
    /** Button text. */
    label?: string;
    /** Picker title and intro. */
    title?: string;
    intro?: string;
    /** Opens straight into the picker (a new sub-event) and reports when it closes. */
    open?: boolean;
    onClose?: () => void;
  }

  let {
    items,
    onCommit,
    label = "+ condition",
    title = "Add a condition",
    intro = "A condition decides whether this row's actions run. They run only when every condition is true. Pick one, then fill in the blank if it has one.",
    open = false,
    onClose,
  }: Props = $props();

  // `open` only seeds the first state: a new sub-event starts in the picker.
  // svelte-ignore state_referenced_locally
  let mode = $state<"closed" | "pick" | "code">(open ? "pick" : "closed");
  let template = $state<{ text: string; cursor: number } | null>(null);

  function close(): void {
    mode = "closed";
    template = null;
    onClose?.();
  }

  function pick(item: PickItem): void {
    if (item.needsInput) {
      template = fillTemplate(item.src);
      mode = "code";
      return;
    }
    void onCommit(item.src).then((err) => {
      if (!err) close();
    });
  }

  async function commit(src: string): Promise<string | null> {
    const err = await onCommit(src);
    if (!err) close();
    return err;
  }
</script>

{#if mode === "pick"}
  <Picker
    {title}
    {intro}
    items={items()}
    empty="This screen has no values to test yet. Add a state field, or write the condition as code, such as local.count > 3."
    onPick={pick}
    onCode={() => {
      template = null;
      mode = "code";
    }}
    onClose={close}
  />
{:else if mode === "code"}
  <span class="cond-code">
    <InlineEdit
      value=""
      label="New condition"
      placeholder="local.count > 3"
      editing={true}
      chip="code"
      {...template ? { initial: template.text, cursor: template.cursor } : {}}
      onCommit={commit}
      onCancel={close}
    />
    <span class="cond-hint muted">Examples: <code>local.serial == ""</code> · <code>local.count &gt;= 3</code> · <code>key == Key.F12</code>. Combine with <code>and</code>, <code>or</code>, <code>not</code>.</span>
  </span>
{:else}
  <button type="button" class="chip add" onclick={() => (mode = "pick")}>{label}</button>
{/if}
