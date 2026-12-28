<script lang="ts">
  import { tr } from "../i18n/index.js";

  /** A small drawing of a screen for the start page and the ready-made screens (A-53). */
  interface Props {
    name: string;
  }
  let { name }: Props = $props();
</script>

<span class="screen-pic" aria-hidden="true">
  <svg viewBox="0 0 160 96" preserveAspectRatio="xMidYMid slice" focusable="false">
    <rect class="p-bg" width="160" height="96" />
    {#if name === "counter"}
      <rect class="p-title" x="16" y="14" width="56" height="7" rx="3.5" />
      <rect class="p-ok" x="16" y="29" width="128" height="32" rx="5" />
      <text class="p-num" x="80" y="52" text-anchor="middle">12</text>
      <rect class="p-main" x="16" y="69" width="82" height="15" rx="4" />
      <rect class="p-soft" x="104" y="69" width="40" height="15" rx="4" />
      <path class="p-on" d="M57 72.5v8M53 76.5h8" />
    {:else if name === "save_units"}
      <rect class="p-ok" x="16" y="12" width="128" height="14" rx="4" />
      <path class="p-check" d="m76 18.500 3 3 6-6" />
      <rect class="p-box" x="16" y="32" width="50" height="27" rx="4" />
      <g class="p-line"><rect x="23" y="38" width="26" height="4" rx="2" /><rect x="23" y="48" width="18" height="4" rx="2" /></g>
      <path class="p-on" d="M54.500 47v-3a3 3 0 0 1 6 0v3M53 47h9v6h-9z" />
      <rect class="p-box" x="74" y="32" width="70" height="27" rx="4" />
      <g class="p-fill"><rect x="81" y="39" width="2" height="13" /><rect x="86" y="39" width="4" height="13" /><rect x="93" y="39" width="2" height="13" /><rect x="98" y="39" width="5" height="13" /><rect x="106" y="39" width="2" height="13" /><rect x="111" y="39" width="3" height="13" /><rect x="117" y="39" width="5" height="13" /><rect x="125" y="39" width="2" height="13" /></g>
      <rect class="p-box" x="16" y="65" width="128" height="21" rx="4" />
      <g class="p-line"><rect x="23" y="70" width="34" height="3" rx="1.5" /><rect x="66" y="70" width="22" height="3" rx="1.5" /><rect x="100" y="70" width="18" height="3" rx="1.5" /><rect x="23" y="78" width="30" height="3" rx="1.5" /><rect x="66" y="78" width="22" height="3" rx="1.5" /><rect x="100" y="78" width="18" height="3" rx="1.5" /></g>
    {:else if name === "sign_in"}
      <rect class="p-title" x="16" y="14" width="66" height="7" rx="3.5" />
      <rect class="p-box" x="16" y="32" width="60" height="17" rx="4" />
      <rect class="p-line" x="22" y="39" width="26" height="4" rx="2" />
      <rect class="p-box" x="84" y="32" width="60" height="17" rx="4" />
      <g class="p-fill"><circle cx="93" cy="40.500" r="2" /><circle cx="100" cy="40.500" r="2" /><circle cx="107" cy="40.500" r="2" /><circle cx="114" cy="40.500" r="2" /></g>
      <rect class="p-main" x="16" y="59" width="128" height="17" rx="4" />
      <path class="p-on" d="M74 67.500h12M82 63.500l4 4-4 4" />
    {:else if name === "scan_confirm"}
      <rect class="p-title" x="16" y="14" width="52" height="7" rx="3.5" />
      <g class="p-fill"><rect x="16" y="31" width="3" height="22" /><rect x="22" y="31" width="5" height="22" /><rect x="30" y="31" width="2" height="22" /><rect x="35" y="31" width="4" height="22" /><rect x="42" y="31" width="2" height="22" /><rect x="47" y="31" width="6" height="22" /><rect x="56" y="31" width="3" height="22" /><rect x="62" y="31" width="4" height="22" /><rect x="69" y="31" width="2" height="22" /></g>
      <rect class="p-main" x="92" y="33" width="52" height="18" rx="4" />
      <rect class="p-ok" x="16" y="62" width="128" height="20" rx="5" />
      <path class="p-check" d="m73 72 5 5 9-10" />
    {:else if name === "list_detail"}
      <rect class="p-title" x="16" y="14" width="40" height="7" rx="3.5" />
      <rect class="p-box" x="16" y="30" width="74" height="54" rx="4" />
      <rect class="p-main" x="16" y="43" width="74" height="13" />
      <g class="p-line"><rect x="23" y="35" width="40" height="4" rx="2" /><rect x="23" y="61" width="48" height="4" rx="2" /><rect x="23" y="73" width="34" height="4" rx="2" /></g>
      <rect class="p-box" x="98" y="30" width="46" height="54" rx="4" />
      <g class="p-line"><rect x="105" y="38" width="22" height="4" rx="2" /><rect x="105" y="50" width="31" height="4" rx="2" /><rect x="105" y="62" width="26" height="4" rx="2" /></g>
    {:else if name === "log_files"}
      <rect class="p-title" x="16" y="14" width="48" height="7" rx="3.5" />
      <rect class="p-box" x="16" y="30" width="52" height="54" rx="4" />
      <rect class="p-main" x="16" y="43" width="52" height="13" />
      <g class="p-line"><rect x="23" y="35" width="30" height="4" rx="2" /><rect x="23" y="61" width="36" height="4" rx="2" /><rect x="23" y="73" width="26" height="4" rx="2" /></g>
      <rect class="p-box" x="76" y="30" width="68" height="54" rx="4" />
      <rect class="p-ok" x="80" y="56" width="60" height="9" rx="2" />
      <g class="p-line"><rect x="83" y="37" width="44" height="3" rx="1.5" /><rect x="83" y="44" width="30" height="3" rx="1.5" /><rect x="83" y="51" width="50" height="3" rx="1.5" /><rect x="83" y="59" width="38" height="3" rx="1.5" /><rect x="83" y="68" width="46" height="3" rx="1.5" /><rect x="83" y="75" width="24" height="3" rx="1.5" /></g>
    {:else}
      <rect class="p-dash" x="30" y="20" width="100" height="56" rx="6" />
      <path class="p-plus" d="M80 38v20M70 48h20" />
    {/if}
  </svg>
</span>
