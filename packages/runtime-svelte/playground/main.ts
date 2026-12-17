import { mount } from "svelte";
import Playground from "./Playground.svelte";

const target = document.getElementById("app");
if (target) {
  mount(Playground, { target });
}
