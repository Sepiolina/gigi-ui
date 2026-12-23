import { mount } from "svelte";
import { TauriHost, tauriWindowFrame } from "@gembarq/host-bridge";
import Instancer from "./Instancer.svelte";

const target = document.getElementById("app");
if (target) {
  mount(Instancer, { target, props: { host: new TauriHost(), frame: tauriWindowFrame() } });
}
