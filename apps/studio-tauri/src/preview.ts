import { mount, unmount } from "svelte";
import { keepsOwnMenu, playChannel, playId, servePreview } from "@gembarq/studio-ide";
import { PreviewApp } from "@gembarq/studio-ide/svelte";
import { DomKeyEventSource } from "@gembarq/runtime-svelte";

/**
 * The page of the running app (RFC-001 §8.5): in a window of its own (`?play=<id>`, A-71), or in an
 * iframe in Studio. It runs the app on the mock host and talks to Studio only through messages.
 */
const target = document.getElementById("preview");
const id = playId(location.search);
const inStudio = window.parent !== window;

function serve(root: HTMLElement): void {
  const link = id !== null ? playChannel(id) : { self: window, target: window.parent };
  // As in Studio (A-67): in the desktop app the browser's menu would offer Reload, which loses
  // unsaved work. An iframe has the same origin as Studio, so it can look.
  if ("__TAURI_INTERNALS__" in (inStudio ? window.parent : window)) {
    window.addEventListener("contextmenu", (e) => {
      if (!keepsOwnMenu(e)) e.preventDefault();
    });
  }
  let name = "";
  /** The app has F11 as a hotkey of its own. */
  let takesF11 = false;
  const size = {
    now: () => ({ width: window.innerWidth, height: window.innerHeight }),
    onChange: (fn: () => void) => {
      window.addEventListener("resize", fn);
      return () => window.removeEventListener("resize", fn);
    },
  };
  // The title bar tells the size, so that somebody who drags the window sees what they get.
  const title = (): void => {
    if (name) document.title = `${name} — ${window.innerWidth} × ${window.innerHeight}`;
  };
  if (id !== null) {
    window.addEventListener("resize", title);
    // F5 belongs to the app here. The page would only start again.
    window.addEventListener("keydown", (e) => {
      if (e.key === "F5" || (e.key.toLowerCase() === "r" && (e.ctrlKey || e.metaKey))) e.preventDefault();
    });
  }
  servePreview({
    self: link.self,
    parent: link.target,
    ...(id !== null ? { size } : {}),
    // A browser fills the screen by itself; the desktop's window needs Studio for it (A-80).
    ...(id !== null && "__TAURI_INTERNALS__" in window
      ? {
          onFullscreenKey: (fn: () => void) => {
            const onKey = (e: KeyboardEvent): void => {
              if (e.key !== "F11" || takesF11) return;
              e.preventDefault();
              if (!e.repeat) fn();
            };
            window.addEventListener("keydown", onKey);
            return () => window.removeEventListener("keydown", onKey);
          },
        }
      : {}),
    keySource: () => new DomKeyEventSource(document, window),
    mount: (session) => {
      const app = mount(PreviewApp, { target: root, props: { session } });
      name = session.load.ir.app.name;
      takesF11 = JSON.stringify([session.load.ir.app_scope, session.load.ir.stations]).includes('"variant":"F11"');
      if (id !== null) title();
      return () => void unmount(app);
    },
  });
}

if (target && (id !== null || inStudio)) serve(target);
else if (target) target.textContent = "Press Play in Gembarq Studio to run an app here.";
