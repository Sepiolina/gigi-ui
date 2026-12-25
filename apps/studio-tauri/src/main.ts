import { mount } from "svelte";
import { loadLanguage, showLanguage, Studio, type StudioApi } from "@gembarq/studio-ide/svelte";
import type { StudioHost } from "@gembarq/studio-ide";
import "@gembarq/studio-ide/studio.css";
import type { WindowFrame } from "@gembarq/host-bridge";
import { EXAMPLES, demoFrame, pickHost, startEngine } from "./boot.js";
import { isTauri } from "./tauri-host.js";

declare global {
  /** `package.json` version, set by `vite.config.ts`. */
  const __STUDIO_VERSION__: string;
  interface Window {
    /** The mounted Studio (browser dev mode only; used by the Playwright suite). */
    __gembarqStudio?: StudioApi;
    /** The host (browser dev mode only): tests script the memory host's helper replies. */
    __gembarqHost?: StudioHost;
  }
}

async function main(): Promise<void> {
  const target = document.getElementById("app");
  if (!target) return;
  // Before the first screen, so that nothing changes its words while somebody looks (A-69).
  await showLanguage(loadLanguage()).catch(() => undefined);
  const host = await pickHost(location.search);
  if (!isTauri()) window.__gembarqHost = host;
  const engine = startEngine();
  let api: StudioApi | null = null;

  let setTitle = (t: string) => {
    document.title = t;
  };
  // The shell opens without the system's title bar; Studio's top bar takes its place (A-55).
  let frame: WindowFrame | undefined = demoFrame(location.search);
  if (isTauri()) {
    frame = (await import("@gembarq/host-bridge")).tauriWindowFrame();
    const { getCurrentWindow } = await import("@tauri-apps/api/window");
    const win = getCurrentWindow();
    setTitle = (t) => {
      document.title = t;
      void win.setTitle(t);
    };
    // Tauri waits for this handler before closing; Studio asks Save / Don't save / Cancel.
    await win.onCloseRequested(async (e) => {
      if (api && !(await api.confirmClose())) e.preventDefault();
    });
  }

  mount(Studio, {
    target,
    props: {
      host,
      engine,
      onTitle: setTitle,
      examples: EXAMPLES,
      version: __STUDIO_VERSION__,
      frame,
      onReady: (a: StudioApi) => {
        api = a;
        if (!isTauri()) window.__gembarqStudio = a;
      },
    },
  });
}

void main();
