/**
 * Where a client PC keeps its log files and how much it writes (A-75), as lines for `instancer.toml`.
 * The keys and their limits are those of `LogConfig` in `gembarq-host`.
 */
import { texts, tr } from "../i18n/index.js";

export type LogPlace = "usual" | "pc" | "shared";
export type LogAmount = "problems" | "normal" | "everything";
export type LogSpace = "small" | "normal" | "large";

export interface LogSetup {
  readonly place: LogPlace;
  /** `D:\Gembarq\logs`, for `pc`. */
  readonly pcFolder: string;
  /** `\\server\gembarq\logs`, for `shared`; each PC gets a folder of its own in it. */
  readonly sharedFolder: string;
  readonly amount: LogAmount;
  readonly space: LogSpace;
  /** One JSON object per line, for programs that collect logs. */
  readonly json: boolean;
}

export const USUAL_LOGS: LogSetup = {
  place: "usual",
  pcFolder: "D:\\Gembarq\\logs",
  sharedFolder: "\\\\server\\gembarq\\logs",
  amount: "normal",
  space: "normal",
  json: false,
};

export const PLACE_WORDS: Readonly<Record<LogPlace, { label: string; help: string }>> = texts(["label", "help"], {
  usual: { label: "Usual folder", help: "Nothing to set up" },
  pc: { label: "A folder on the PC", help: "Such as on drive D" },
  shared: { label: "A shared folder", help: "All PCs in one place" },
});

export const AMOUNT_WORDS: Readonly<Record<LogAmount, { label: string; help: string }>> = texts(["label", "help"], {
  problems: { label: "Problems only", help: "What went wrong or looks odd. The files stay small." },
  normal: { label: "Normal", help: "Also screens, scans, requests and what the app writes itself." },
  everything: { label: "Everything", help: "Also the start and end of every event. For finding a fault, not for every day." },
});

/** Every PC knows this place, whatever `instancer.toml` says. */
export const USUAL_FOLDER = "%LOCALAPPDATA%\\com.gembarq.instancer\\logs";
/** Stands for the PC's `instancer_id` in a folder. */
export const PC_PLACEHOLDER = "{instancer_id}";
/** The PC in the example. */
export const EXAMPLE_PC = "LINE01-ST07";

const LEVELS: Readonly<Record<LogAmount, string>> = { problems: "warn", normal: "info", everything: "debug" };
const SPACES: Readonly<Record<LogSpace, { readonly mb: number; readonly keep: number }>> = {
  small: { mb: 2, keep: 9 },
  normal: { mb: 10, keep: 10 },
  large: { mb: 50, keep: 19 },
};

/** The most that all log files of a PC take, in MB: those kept and the one being written. */
export function spaceMb(space: LogSpace): number {
  return SPACES[space].mb * (SPACES[space].keep + 1);
}

/** The folder for `[log] folder`, or `null` for the usual one. */
export function logFolder(s: LogSetup): string | null {
  if (s.place === "usual") return null;
  const typed = (s.place === "pc" ? s.pcFolder : s.sharedFolder).trim();
  if (s.place === "pc" || typed.includes(PC_PLACEHOLDER)) return typed;
  const slash = typed.includes("\\") || !typed.includes("/") ? "\\" : "/";
  return `${typed.replace(/[\\/]+$/, "")}${slash}${PC_PLACEHOLDER}`;
}

/** The whole path of the log on the example PC. */
export function exampleFile(s: LogSetup): string {
  const folder = (logFolder(s) ?? USUAL_FOLDER).replaceAll(PC_PLACEHOLDER, EXAMPLE_PC);
  const slash = folder.includes("\\") || !folder.includes("/") ? "\\" : "/";
  return `${folder.replace(/[\\/]+$/, "")}${slash}instancer.log`;
}

/** What is wrong with the typed folder. With `stop`, a PC could not use it at all. */
export function folderTrouble(s: LogSetup): { readonly text: string; readonly stop: boolean } | null {
  const folder = logFolder(s);
  if (folder === null) return null;
  const typed = (s.place === "pc" ? s.pcFolder : s.sharedFolder).trim();
  if (typed === "") return { text: tr("Type the folder."), stop: true };
  const rest = typed.replaceAll(PC_PLACEHOLDER, "").replace(/^[A-Za-z]:/, "");
  const bad = /[<>:"|?*{}]/.exec(rest)?.[0];
  if (bad) return { text: tr("A folder name cannot contain {1}", bad), stop: true };
  const network = /^(\\\\|\/\/)[^\\/]/.test(typed);
  if (s.place === "shared") {
    if (network || typed.startsWith("/")) return null;
    if (/^[A-Za-z]:/.test(typed)) return { text: tr("A network drive such as {1} may be missing when the app starts by itself. Write its address instead, such as \\\\server\\logs.", typed.slice(0, 2).toUpperCase()), stop: false };
    return { text: tr("A shared folder starts with the name of the server, such as \\\\server\\logs."), stop: true };
  }
  if (network) return { text: tr("This folder is on the network. Pick “A shared folder”, so that every PC writes its own file."), stop: false };
  if (!/^([A-Za-z]:[\\/]|\/)/.test(typed)) return { text: tr("Start with the drive, such as D:\\. Without it, the folder is made next to instancer.toml."), stop: false };
  return null;
}

/** A TOML string; single quotes keep the backslashes of a Windows path as they are. */
function tomlText(s: string): string {
  return s.includes("'") ? JSON.stringify(s) : `'${s}'`;
}

/** Lines for `instancer.toml`, or `null` when a PC does all of this by itself. */
export function logSetupLines(s: LogSetup): string | null {
  const lines: string[] = [];
  const folder = logFolder(s);
  if (folder !== null) lines.push(`folder = ${tomlText(folder)}`);
  if (s.amount !== "normal") lines.push(`level = "${LEVELS[s.amount]}"`);
  if (s.space !== "normal") lines.push(`max_file_mb = ${SPACES[s.space].mb}`, `keep_files = ${SPACES[s.space].keep}`);
  if (s.json) lines.push('format = "json"');
  return lines.length ? ["[log]", ...lines].join("\n") : null;
}

type Fields = Readonly<Record<string, string | number>>;
/** Lines as the Instancer writes them, from the least to the most severe. */
const SAMPLE: readonly { readonly from: LogAmount; readonly level: string; readonly category: string; readonly msg: string; readonly fields: Fields }[] = [
  { from: "everything", level: "debug", category: "event", msg: "Event started: scan", fields: { screen: "Packing" } },
  { from: "normal", level: "info", category: "api", msg: "Mes.order answered 200 in 42 ms", fields: { ms: 42, status: 200 } },
  { from: "problems", level: "warn", category: "api", msg: "Mes.order answered 503 in 9 ms", fields: { ms: 9, status: 503 } },
];
const ORDER: readonly LogAmount[] = ["problems", "normal", "everything"];

export interface SampleLine {
  readonly key: string;
  readonly text: string;
  /** Whether a PC set up like this writes it. */
  readonly written: boolean;
}

/** A few lines as they would stand in the file. */
export function sampleLines(s: LogSetup): SampleLine[] {
  return SAMPLE.map((l, i) => {
    const time = `2026-12-25T14:55:0${i + 1}.120Z`;
    const text = s.json
      ? JSON.stringify(Object.fromEntries(Object.entries({ time, level: l.level, category: l.category, msg: l.msg, ...l.fields }).sort(([a], [b]) => (a < b ? -1 : 1))))
      : `${time} ${l.level.toUpperCase().padEnd(5)} [${l.category}] ${l.msg} ${Object.entries(l.fields).map(([k, v]) => `${k}=${v}`).join(" ")}`;
    return { key: l.from, text, written: ORDER.indexOf(l.from) <= ORDER.indexOf(s.amount) };
  });
}

/** Choices as they were kept, with the usual one for whatever does not fit. */
export function readLogSetup(v: unknown): LogSetup {
  const o = (typeof v === "object" && v !== null ? v : {}) as Record<string, unknown>;
  const one = <T extends string>(x: unknown, of: Readonly<Record<T, unknown>>, or: T): T => (typeof x === "string" && Object.hasOwn(of, x) ? (x as T) : or);
  const text = (x: unknown, or: string): string => (typeof x === "string" ? x : or);
  return {
    place: one(o["place"], PLACE_WORDS, USUAL_LOGS.place),
    pcFolder: text(o["pcFolder"], USUAL_LOGS.pcFolder),
    sharedFolder: text(o["sharedFolder"], USUAL_LOGS.sharedFolder),
    amount: one(o["amount"], AMOUNT_WORDS, USUAL_LOGS.amount),
    space: one(o["space"], SPACES, USUAL_LOGS.space),
    json: o["json"] === true,
  };
}
