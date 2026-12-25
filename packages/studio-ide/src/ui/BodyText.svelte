<script lang="ts">
  /** Made-up data as text (A-73). What is not finished stays here, and the last good data in the file. */
  import { jsonProblem } from "@gembarq/mock-sim";
  import { message, tr } from "../i18n/index.js";

  interface Props {
    label: string;
    value: unknown;
    /** `undefined` for no data. */
    onValue: (value: unknown) => void;
  }

  let { label, value, onValue }: Props = $props();
  const textOf = (v: unknown): string => (typeof v === "string" ? v : v === undefined ? "" : JSON.stringify(v, null, 2));
  const shown = $derived(textOf(value));
  let typed = $state<string | null>(null);
  let bad = $state<string | null>(null);
  /** What the last typing gave: anything else comes from outside, such as undo, and counts. */
  let mine: string | null = null;
  $effect(() => {
    if (shown === mine) return;
    mine = null;
    typed = null;
    bad = null;
  });

  function give(v: unknown): void {
    bad = null;
    mine = textOf(v);
    onValue(v);
  }

  /** Text that is not JSON is a plain answer, as many servers give for problems. */
  function type(text: string): void {
    typed = text;
    const t = text.trim();
    if (t === "") return give(undefined);
    const p = jsonProblem(text);
    if (!p) return give(JSON.parse(text));
    if (/^[[{"]/.test(t)) {
      mine = shown;
      bad = tr("Line {1}: {2}", p.line, message(p.text));
    } else give(text);
  }
</script>

<textarea class="case-body" aria-label={label} aria-invalid={bad !== null} rows={Math.min(12, Math.max(3, (typed ?? shown).split("\n").length))} spellcheck="false" value={typed ?? shown} oninput={(e) => type(e.currentTarget.value)} onblur={() => bad === null && (typed = null)}></textarea>
{#if bad !== null}<p class="error" role="alert">{tr("This is not right yet. {1}", bad)}</p>{/if}
