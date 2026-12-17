import { mount } from "svelte";
import { TauriHost } from "@gigiui/host-bridge";
import Station from "./Station.svelte";

const target = document.getElementById("app");
if (target) {
  mount(Station, { target, props: { host: new TauriHost() } });
}
