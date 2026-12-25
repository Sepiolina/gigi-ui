<script lang="ts">
  /**
   * A text of Studio with some words in bold (`**Look**`) or as code (`` `instancer.toml` ``), so
   * that the whole sentence can be translated at once (A-69).
   */
  import { tr } from "../i18n/index.js";

  interface Props {
    /** The English text. */
    text: string;
    values?: readonly (string | number)[];
  }

  let { text, values = [] }: Props = $props();
  // The marks are read before the values are filled in: a value may have a `*` of its own.
  const parts = $derived(
    tr(text)
      .split(/(\*\*[\s\S]+?\*\*|`[^`]+`)/)
      .filter((p) => p !== "")
      .map((p) => {
        const mark = p.startsWith("**") ? "b" : p.startsWith("`") ? "code" : "";
        const plain = mark === "b" ? p.slice(2, -2) : mark === "code" ? p.slice(1, -1) : p;
        return { mark, text: plain.replace(/\{(\d+)\}/g, (whole, n: string) => String(values[Number(n) - 1] ?? whole)) };
      }),
  );
</script>

{#each parts as p, i (i)}{#if p.mark === "b"}<b>{p.text}</b>{:else if p.mark === "code"}<code>{p.text}</code>{:else}{p.text}{/if}{/each}
