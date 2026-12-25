<script lang="ts">
  /** Offers to keep what the app changes, for requests that look like a normal REST resource (A-72). */
  import { tr } from "../i18n/index.js";
  import type { Resource } from "../model/made-up-server.js";
  import Icon from "./Icon.svelte";

  interface Props {
    resource: Resource;
    onTurnOn: () => void;
  }

  let { resource, onTurnOn }: Props = $props();
</script>

<div class="server-offer">
  <Icon name="server" size={18} />
  <p><strong>{tr("Act like a real server")}</strong><span class="muted">{tr("What the app adds, changes or deletes in “{1}” is there when it asks again.", resource.name)}</span></p>
  <button type="button" class="btn small" onclick={onTurnOn}>{tr("Turn on")}</button>
</div>
