import { mount, unmount } from "svelte";
import { servePreview } from "@gigiui/studio-ide";
import { PreviewApp } from "@gigiui/studio-ide/svelte";
import { DomKeyEventSource } from "@gigiui/runtime-svelte";

/**
 * Live Preview page (RFC-001 §8.5), loaded by Studio in an iframe. It runs the app on the mock
 * host and talks to Studio only through `postMessage`.
 */
const target = document.getElementById("preview");
if (target && window.parent !== window) {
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
  target.textContent = "Open Live Preview from GIGI Studio.";
}
