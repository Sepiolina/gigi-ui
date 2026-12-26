/** Words of the updates of Studio itself (A-77): what is new, how far it is, what went wrong. */

import type { StudioUpdates, UpdateFailure, UpdateOffer } from "../host.js";
import { errorText, tr } from "../i18n/index.js";

/** One line of what is new. */
export interface NewsLine {
  readonly kind: "heading" | "item" | "text";
  readonly text: string;
}

/** Links, bold and code of Markdown as plain text. */
function plain(text: string): string {
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|`)/g, "")
    .trim();
}

/**
 * The news in the notes of a release: everything above the list of files. Only plain text comes
 * out, so nothing in the notes can be pressed or loaded.
 */
export function newsOf(notes: string): NewsLine[] {
  const out: NewsLine[] = [];
  let joined = false;
  for (const raw of notes.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^#+\s*(files|downloads?)\b/i.test(line) || line.startsWith("|")) break;
    const last = out.at(-1);
    const heading = /^#+\s+(.*)$/.exec(line);
    const item = /^[-*+]\s+(.*)$/.exec(line);
    if (line === "" || /^<!--.*-->$/.test(line)) joined = false;
    else if (heading) {
      out.push({ kind: "heading", text: plain(heading[1]!) });
      joined = false;
    } else if (item) {
      out.push({ kind: "item", text: plain(item[1]!) });
      joined = true;
    } else if (joined && last) out[out.length - 1] = { ...last, text: `${last.text} ${plain(line)}` };
    else {
      out.push({ kind: "text", text: plain(line) });
      joined = true;
    }
  }
  return out;
}

/** What an update command rejected with. */
export function asFailure(e: unknown): UpdateFailure {
  if (typeof e === "object" && e !== null && typeof (e as UpdateFailure).kind === "string") return e as UpdateFailure;
  return { kind: "answer", detail: errorText(e) };
}

/** Says it in a sentence, with what to do. */
export function failureText(f: UpdateFailure): string {
  switch (f.kind) {
    case "offline":
      return tr("GitHub cannot be reached. Check the internet connection and try again.");
    case "busy":
      return tr("GitHub has had too many questions from this network. Try again in an hour.");
    case "damaged":
      return tr("The file did not arrive as it was published, so it was thrown away. Try again.");
    case "stopped":
      return tr("Stopped. Nothing was changed.");
    case "nothing":
      return tr("Look for updates again first.");
    case "disk":
      return tr("The update could not be written to this computer: {1}", f.detail);
    case "install":
      return tr("The update could not be installed: {1}. This Studio still works.", f.detail);
    case "answer":
      return tr("GitHub gave an answer that Studio does not understand: {1}", f.detail);
  }
}

/** Pretend updates for tests and demos: `version` is out, and fetching it takes `steps` moments. */
export function pretendUpdates(version: string, notes: string, steps = 4, ms = 0): StudioUpdates & { installs: number; pages: number } {
  let stopped = false;
  const offer: UpdateOffer = { version, notes, published: "2027-01-02T08:00:00Z", size: 10 * 1024 * 1024 };
  const fail = (kind: "stopped"): void => {
    throw { kind } satisfies UpdateFailure;
  };
  return {
    installs: 0,
    pages: 0,
    check: async () => offer,
    async fetch(onProgress) {
      stopped = false;
      for (let i = 1; i <= steps; i++) {
        await new Promise((r) => setTimeout(r, ms));
        if (stopped) fail("stopped");
        onProgress((offer.size! * i) / steps);
      }
    },
    stop: () => void (stopped = true),
    async install() {
      this.installs++;
    },
    async openPage() {
      this.pages++;
    },
  };
}
