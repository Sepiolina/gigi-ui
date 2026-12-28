import { getCurrentWindow } from "@tauri-apps/api/window";

/** What the window looks like right now. */
export interface WindowState {
  readonly maximized: boolean;
  /** Kiosk mode: there is no frame to show. */
  readonly fullscreen: boolean;
  readonly focused: boolean;
}

/**
 * The desktop window as the page's own title bar needs it (A-55): the shells open without the
 * system's title bar, so the page draws one and calls these. In a browser there is none.
 */
export interface WindowFrame {
  /** Who draws the thin edge around the window: Windows does it itself. */
  readonly edge: "system" | "page";
  minimize(): void;
  toggleMaximize(): void;
  /** Fills the whole screen without borders, or goes back to the window (A-80). */
  setFullscreen(on: boolean): void;
  /** Asks the window to close; the shell may still ask about unsaved changes. */
  close(): void;
  /** Moves the window with the pointer until the button is released. */
  startDrag(): void;
  /** Reports the state now and after every change; returns the function that stops it. */
  watch(onState: (s: WindowState) => void): () => void;
}

/** The parts of Tauri's window this uses (`getCurrentWindow()`). */
export interface TauriWindowLike {
  minimize(): Promise<void>;
  toggleMaximize(): Promise<void>;
  setFullscreen(on: boolean): Promise<void>;
  close(): Promise<void>;
  startDragging(): Promise<void>;
  isMaximized(): Promise<boolean>;
  isFullscreen(): Promise<boolean>;
  isFocused(): Promise<boolean>;
  onResized(handler: () => void): Promise<() => void>;
  onFocusChanged(handler: (e: { payload: boolean }) => void): Promise<() => void>;
}

/** What a page assumes until the window has answered: no frame yet, so a kiosk never flashes one. */
export const UNKNOWN_WINDOW: WindowState = { maximized: false, fullscreen: true, focused: true };

/** `WindowFrame` over a Tauri window. */
export class TauriWindowFrame implements WindowFrame {
  readonly edge: "system" | "page";

  constructor(
    private readonly win: TauriWindowLike,
    userAgent: string = globalThis.navigator?.userAgent ?? "",
  ) {
    this.edge = userAgent.includes("Windows") ? "system" : "page";
  }

  // A refused call (the window is already gone) leaves nothing to do about it.
  minimize(): void {
    this.win.minimize().catch(() => undefined);
  }

  toggleMaximize(): void {
    this.win.toggleMaximize().catch(() => undefined);
  }

  setFullscreen(on: boolean): void {
    this.win.setFullscreen(on).catch(() => undefined);
  }

  close(): void {
    this.win.close().catch(() => undefined);
  }

  startDrag(): void {
    this.win.startDragging().catch(() => undefined);
  }

  watch(onState: (s: WindowState) => void): () => void {
    let stopped = false;
    let turn = 0;
    const offs: (() => void)[] = [];
    const read = async (): Promise<void> => {
      const mine = ++turn;
      const [maximized, fullscreen, focused] = await Promise.all([this.win.isMaximized(), this.win.isFullscreen(), this.win.isFocused()]);
      // Only the latest question counts: answers can overtake each other while resizing.
      if (!stopped && mine === turn) onState({ maximized, fullscreen, focused });
    };
    const again = (): void => void read().catch(() => undefined);
    for (const p of [this.win.onResized(again), this.win.onFocusChanged(again)]) {
      p.then((off) => (stopped ? off() : void offs.push(off))).catch(() => undefined);
    }
    again();
    return () => {
      stopped = true;
      for (const off of offs) off();
    };
  }
}

/** The frame of the window this page runs in. Only call it inside a Tauri shell. */
export function tauriWindowFrame(): WindowFrame {
  return new TauriWindowFrame(getCurrentWindow());
}
