<script lang="ts" module>
  export type { IconName } from "./icons.js";
</script>

<script lang="ts">
  import { ICONS, type IconName } from "./icons.js";

  interface Props {
    name: IconName;
    size?: number;
    /** Accessible label; without one the icon is decorative. */
    label?: string;
  }
  let { name, size = 16, label }: Props = $props();
</script>

<svg
  class="icon-svg"
  width={size}
  height={size}
  viewBox="0 0 24 24"
  fill="none"
  stroke="currentColor"
  stroke-width="1.75"
  stroke-linecap="round"
  stroke-linejoin="round"
  role={label ? "img" : undefined}
  aria-label={label}
  aria-hidden={label ? undefined : "true"}
  focusable="false"
><path d={ICONS[name]} /></svg>
