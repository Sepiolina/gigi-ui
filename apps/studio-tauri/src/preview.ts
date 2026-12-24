import { mount, unmount } from "svelte";
import { keepsOwnMenu, servePreview } from "@gembarq/studio-ide";
import { PreviewApp } from "@gembarq/studio-ide/svelte";
import { DomKeyEventSource } from "@gembarq/runtime-svelte";

/**
 * Live Preview page (RFC-001 §8.5), loaded by Studio in an iframe. It runs the app on the mock
 * host and talks to Studio only through `postMessage`.
 */
const target = document.getElementById("preview");
if (target && window.parent !== window) {
  // As in Studio around it (A-67): in the desktop app the browser's menu would offer Reload, which
  // loses unsaved work. The page has the same origin as Studio, so it can look.
  if ("__TAURI_INTERNALS__" in window.parent) {
    window.addEventListener("contextmenu", (e) => {
      if (!keepsOwnMenu(e)) e.preventDefault();
    });
  }
  servePreview({
    self: window,
    parent: window.parent,
    keySource: () => new DomKeyEventSource(document, window),
    mount: (session) => {
      const app = mount(PreviewApp, { target, props: { session } });
      return () => void unmount(app);
    },
  });
} else if (target) {
  target.textContent = "Open Live Preview from Gembarq Studio.";
}
