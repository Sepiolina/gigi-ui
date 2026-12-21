import { mount } from "svelte";
import { TauriHost } from "@gembarq/host-bridge";
import Instancer from "./Instancer.svelte";

const target = document.getElementById("app");
if (target) {
  mount(Instancer, { target, props: { host: new TauriHost() } });
}
