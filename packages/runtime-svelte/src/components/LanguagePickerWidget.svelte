<script lang="ts">
  import { languageName, type GembarqRuntime } from "@gembarq/runtime-core";

  interface Props {
    runtime: GembarqRuntime;
    rev: number;
    designMode: boolean;
    disabled: boolean;
    label: string;
  }

  /** `LanguagePicker` (A-68): a button for each language of the app, named in that language. */
  let { runtime, rev, designMode, disabled, label }: Props = $props();

  let now = $derived.by(() => {
    void rev;
    return runtime.language;
  });
  let name = $derived.by(() => {
    void rev;
    return label || runtime.say("Language");
  });
</script>

<div class="gembarq-field">
  {#if label}<span class="gembarq-field-label">{label}</span>{/if}
  <div class="gembarq-languages" role="group" aria-label={name}>
    {#each runtime.languages as code (code)}
      <button
        type="button"
        class="gembarq-btn"
        lang={code}
        data-variant={code === now ? "primary" : "secondary"}
        aria-pressed={code === now}
        {disabled}
        onclick={() => {
          if (!designMode) runtime.setLanguage(code);
        }}
      >
        {languageName(code)}
      </button>
    {/each}
  </div>
</div>
