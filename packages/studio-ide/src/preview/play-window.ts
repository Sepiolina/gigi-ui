import type { FrameWindow, PostTarget } from "./frame.js";

/**
 * The window an app plays in (A-71). It is a real window of the computer, so the author sees the
 * app at its true size and how it behaves when the window changes. It shows `preview.html?play=<id>`
 * and talks to Studio through a broadcast channel of that name: the same messages as the iframe's,
 * and the same way in a browser and in the desktop app.
 */
export interface PlayWindow {
  /** Brings it to the front. */
  focus(): void;
  resize(width: number, height: number): void;
  /** Fills the screen with the app, or gives it its window back (desktop only, A-80). */
  fullscreen?(): void;
  close(): void;
}

/** What a window to play in needs. `width` and `height` are the room for the app, without the frame. */
export interface PlayWindowRequest {
  /** Names the channel; letters and digits only. */
  readonly id: string;
  /** Address of the page, with `?play=<id>`. */
  readonly url: string;
  readonly title: string;
  readonly width: number;
  readonly height: number;
  /** The app fills the screen of its PC, so it does here too (A-80). */
  readonly fullscreen?: boolean;
  /** Stays in front of Studio (desktop only). */
  readonly onTop: boolean;
  /** The author closed it, or the computer did. Not called after {@link PlayWindow.close}. */
  readonly onClosed: () => void;
}

export type OpenPlayWindow = (req: PlayWindowRequest) => Promise<PlayWindow | null>;

const PARAM = "play";

/** Address of the page for channel `id`. */
export function playUrl(previewUrl: string, id: string): string {
  return `${previewUrl}${previewUrl.includes("?") ? "&" : "?"}${PARAM}=${id}`;
}

/** The channel a page was opened for, or `null` when it is an iframe in Studio. */
export function playId(search: string): string | null {
  const id = new URLSearchParams(search).get(PARAM);
  return id !== null && /^[a-z0-9]+$/i.test(id) ? id : null;
}

/** One end of the channel between Studio and the window, in the shape the preview's messages use. */
export function playChannel(id: string): { readonly self: FrameWindow; readonly target: PostTarget; readonly close: () => void } {
  const channel = new BroadcastChannel(`gembarq-play-${id}`);
  const target: PostTarget = { postMessage: (m) => channel.postMessage(m) };
  const heard = new Map<(ev: MessageEvent) => void, (ev: MessageEvent) => void>();
  return {
    self: {
      addEventListener: (type, fn) => {
        // Only the other end speaks here, so every message comes from it.
        const on = (ev: MessageEvent): void => fn({ data: ev.data as unknown, source: target } as unknown as MessageEvent);
        heard.set(fn, on);
        channel.addEventListener(type, on);
      },
      removeEventListener: (type, fn) => {
        const on = heard.get(fn);
        if (on) channel.removeEventListener(type, on);
        heard.delete(fn);
      },
    },
    target,
    close: () => channel.close(),
  };
}

/** Where the last window stood, so that the next one of that size opens there. */
let last: { readonly asked: string; readonly x: number; readonly y: number; readonly width: number; readonly height: number } | null = null;

/** Opens the window with the browser's own means. `null` when the browser does not allow it. */
export const openBrowserPlayWindow: OpenPlayWindow = async (req) => {
  const asked = `${req.width}x${req.height}`;
  // A page may not fill the screen by itself; the largest window there is comes close.
  const at = !req.fullscreen && last?.asked === asked ? last : null;
  const room = window.screen;
  const width = Math.min(at?.width ?? (req.fullscreen ? Infinity : req.width), room.availWidth);
  const height = Math.min(at?.height ?? (req.fullscreen ? Infinity : req.height), room.availHeight);
  const left = at?.x ?? Math.max(0, Math.round((room.availWidth - width) / 2));
  const top = at?.y ?? Math.max(0, Math.round((room.availHeight - height) / 2));
  const w = window.open(req.url, `gembarq-play-${req.id}`, `popup,width=${width},height=${height},left=${left},top=${top}`);
  if (!w) return null;
  const keep = (): void => {
    if (!w.closed && w.innerWidth > 0) last = { asked, x: w.screenX, y: w.screenY, width: w.innerWidth, height: w.innerHeight };
  };
  const over = (): void => {
    clearInterval(watch);
    window.removeEventListener("pagehide", close);
  };
  const watch = setInterval(() => {
    if (!w.closed) return keep();
    over();
    req.onClosed();
  }, 300);
  const close = (): void => {
    keep();
    over();
    w.close();
  };
  // Without Studio nobody answers the app any more.
  window.addEventListener("pagehide", close);
  return {
    focus: () => w.focus(),
    resize: (x, y) => w.resizeBy(x - w.innerWidth, y - w.innerHeight),
    close,
  };
};
