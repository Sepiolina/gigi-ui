import type { StudioUpdates, UpdateFailure, UpdateOffer } from "../host.js";
import { asFailure } from "../model/updates.js";
import { loadUpdatePrefs, saveUpdatePrefs, type UpdatePrefs } from "./prefs.js";

/** Studio looks after its first moments, which belong to the author's app. */
const FIRST_LOOK_MS = 3_000;
/** And once a day in a Studio that stays open. */
const NEXT_LOOK_MS = 24 * 60 * 60 * 1000;

export type UpdateStep = "idle" | "looking" | "fetching" | "ready" | "installing";

/** Updates of Studio itself (A-77): what is known, and how far the current one is. */
export class Updates {
  step = $state<UpdateStep>("idle");
  offer = $state.raw<UpdateOffer | null>(null);
  /** Why the last thing the author asked for did not work. */
  failure = $state.raw<UpdateFailure | null>(null);
  /** An answer came at least once, so "you have the newest" is known to be true. */
  looked = $state(false);
  bytes = $state(0);
  /** The update window. */
  open = $state(false);
  prefs = $state.raw<UpdatePrefs>(loadUpdatePrefs());

  constructor(private readonly host: StudioUpdates) {}

  /** The one message about a version; it is put away for good. */
  get news(): UpdateOffer | null {
    return this.offer && !this.open && this.step === "idle" && this.offer.version !== this.prefs.seen ? this.offer : null;
  }

  set(part: Partial<UpdatePrefs>): void {
    this.prefs = { ...this.prefs, ...part };
    saveUpdatePrefs(part);
  }

  /** Looks by itself, now and then; call the result to end that. It never says that it failed. */
  watch(first = FIRST_LOOK_MS): () => void {
    const look = (): void => {
      if (this.prefs.auto) void this.look(true);
    };
    const soon = setTimeout(look, first);
    const daily = setInterval(look, NEXT_LOOK_MS);
    return () => {
      clearTimeout(soon);
      clearInterval(daily);
    };
  }

  async look(quiet = false): Promise<void> {
    if (this.step !== "idle") return;
    if (!quiet) this.failure = null;
    this.step = "looking";
    try {
      this.offer = await this.host.check();
      this.looked = true;
    } catch (e) {
      if (!quiet) this.failure = asFailure(e);
    }
    this.step = "idle";
  }

  /** Opens the window; looks first unless a newer version is known. */
  show(): void {
    this.open = true;
    if (this.offer) this.set({ seen: this.offer.version });
    else void this.look();
  }

  close(): void {
    this.open = false;
    this.failure = null;
    if (this.offer) this.set({ seen: this.offer.version });
  }

  async fetch(): Promise<void> {
    if (!this.offer || this.step !== "idle") return;
    this.failure = null;
    this.bytes = 0;
    this.step = "fetching";
    try {
      await this.host.fetch((n) => (this.bytes = n));
      this.step = "ready";
    } catch (e) {
      this.failure = asFailure(e);
      this.step = "idle";
    }
  }

  stop(): void {
    this.host.stop();
  }

  /** Installs what was fetched; Studio closes when it works. `from` and `file` are for its next start. */
  async install(from: string, file: string): Promise<void> {
    if (!this.offer || this.step !== "ready") return;
    this.failure = null;
    this.step = "installing";
    this.set({ pending: { from, to: this.offer.version, file } });
    try {
      await this.host.install();
    } catch (e) {
      this.set({ pending: null });
      this.failure = asFailure(e);
      // A file that is not as published is gone; the others can be tried again.
      this.step = this.failure.kind === "damaged" || this.failure.kind === "nothing" ? "idle" : "ready";
    }
  }

  async openPage(): Promise<void> {
    try {
      await this.host.openPage();
    } catch (e) {
      this.failure = asFailure(e);
    }
  }
}
