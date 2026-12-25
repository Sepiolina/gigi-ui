<script lang="ts">
  import { BUILTIN_DESCRIPTORS } from "@gembarq/ir-types";

  /** A drawing that comes with Gembarq (A-70). A name it does not have draws nothing. */
  interface Props {
    name: string;
    /** It stands before words on the same line. */
    before?: boolean;
  }

  let { name, before = false }: Props = $props();
  const path = $derived(name === "" ? undefined : BUILTIN_DESCRIPTORS.icons.find((i) => i.name === name)?.path);
</script>

{#if path}
  <svg class="gembarq-icon" class:before viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" data-icon={name}><path d={path} /></svg>
{/if}
