import type { FileHandle, FolderPage, FolderSaveSpec, FolderState } from "@gembarq/host-bridge";
import type { BehaviorContext, BehaviorDefinition } from "../behavior.js";
import { formatValue, isFileValue, makeErr, makeFileValue, makeOk, makeTagged, type RuntimeValue } from "../value.js";
import { spreadsheetTime } from "./record-store.js";

/** Most files a folder lists. */
const MAX_SHOW = 5_000;
const DEFAULT_SHOW = 200;
/** Listing a folder more often than this helps nobody and loads network shares. */
const SHORTEST_EVERY_MS = 1_000;
/** How often a folder that can be away is looked at (A-76). */
export const LOOK_EVERY_MS = 5_000;
/** Most text `read_text` returns. */
export const MAX_TEXT_BYTES = 10 * 1024 * 1024;

/** What a `FileList` or `FolderField` shows of its folder. */
export interface FolderView {
  /** Where the files are, as text. */
  readonly path: string;
  /** The operator pointed at this folder. */
  readonly chosen: boolean;
  /** Whether this PC lets the operator point at another folder. */
  readonly canChoose: boolean;
  /** Newest first. */
  readonly files: readonly FileHandle[];
  /** How many files match, also those that are not in `files`. */
  readonly count: number;
  readonly busy: boolean;
  /** Why there are no files, or `""`. */
  readonly problem: string;
  /** The folder was read at least once, or could not be. */
  readonly loaded: boolean;
}

/** The parts of a `Folder` that widgets use (A-60). */
export interface FolderAccess {
  view(): FolderView;
  refresh(): Promise<void>;
  /** Opens the folder dialog; `false` when the operator changed their mind. */
  choose(): Promise<boolean>;
  useDefault(): Promise<void>;
}

/** `FileError.Io` with the reason. */
export function fileError(err: unknown): RuntimeValue {
  return makeErr(makeTagged("Io", [err instanceof Error ? err.message : String(err)]));
}

/** Folder for the date in this PC's time zone: `day` → `2026-12-26`, `month` → `2026-12`. */
export function datedFolder(every: string, now: number): string {
  const length = { day: 10, month: 7, year: 4 }[every];
  return length === undefined ? "" : spreadsheetTime(new Date(now).toISOString()).slice(0, length);
}

/** Whether an event waits for this folder to go away or to come back. */
function isWatched(ctx: BehaviorContext): boolean {
  const handlers = ctx.scope === "app" ? ctx.ir.app_scope.handlers : ctx.ir.stations.flatMap((s) => s.handlers);
  return handlers.some((h) => {
    const t = h.trigger;
    return (t.kind === "app_behavior" || t.kind === "station_behavior") && t.behavior === ctx.behaviorId && (t.event === "away" || t.event === "back");
  });
}

/** Built-in `Folder@1` behavior (A-60): the newest files of a folder on the client PC. */
export const folderBehavior: BehaviorDefinition = {
  kind: "Folder",
  version: 1,
  triggers: ["error", "away", "back"],
  actions: ["refresh", "choose", "use_default", "read_text", "check", "make_folder", "add_line", "save", "save_text"],
  expressions: ["files", "count", "path", "chosen", "busy", "problem", "reachable", "waiting"],
  create(ctx: BehaviorContext) {
    const folder = formatValue(ctx.props["folder"] ?? "");
    const pattern = formatValue(ctx.props["pattern"] ?? "").trim();
    const show = ctx.props["show"];
    const every = ctx.props["every"];
    const keep = ctx.props["when_away"] === "keep";
    const prefix = formatValue(ctx.props["prefix"] ?? "");
    const newFolder = formatValue(ctx.props["new_folder"] ?? "none");
    const spec = {
      scopeId: ctx.scopeId,
      epoch: ctx.epoch,
      folder,
      subfolders: ctx.props["subfolders"] === true,
      limit: typeof show === "number" ? Math.min(MAX_SHOW, Math.max(1, Math.floor(show))) : DEFAULT_SHOW,
      ...(pattern !== "" ? { pattern } : {}),
    };

    let page: FolderPage = { path: "", chosen: false, canChoose: false, total: 0, files: [] };
    let problem = "";
    let loaded = false;
    let running: Promise<void> | null = null;
    let again = false;
    /** Somebody asked for this listing. Those of `every` go unseen, so nothing blinks. */
    let busy = false;
    let fileValues: RuntimeValue[] = [];

    const readOnce = async (): Promise<void> => {
      let next: FolderPage;
      try {
        next = await ctx.host.folderList(spec, ctx.signal);
      } catch (err) {
        next = { ...page, total: 0, files: [], problem: err instanceof Error ? err.message : String(err) };
      }
      if (ctx.signal.aborted) return;
      page = next;
      fileValues = next.files.map(makeFileValue);
      loaded = true;
      const before = problem;
      problem = next.problem ?? "";
      if (problem !== "" && problem !== before) ctx.emit("error", [makeTagged("Io", [problem])]);
    };

    /** One listing at a time. Asking during one reads the folder once more after it. */
    const refresh = (quiet = false): Promise<void> => {
      if (!quiet && !busy) {
        busy = true;
        ctx.changed?.();
      }
      if (running) {
        again = true;
        return running;
      }
      running = (async () => {
        do {
          again = false;
          await readOnce();
        } while (again && !ctx.signal.aborted);
      })().finally(() => {
        running = null;
        busy = false;
        if (!ctx.signal.aborted) ctx.changed?.();
      });
      return running;
    };

    /** Until the folder was looked at, nothing says that it is away. */
    let state: FolderState = { reachable: true, waiting: 0 };
    let looking: Promise<void> | null = null;
    let watching = false;

    const lookOnce = async (): Promise<void> => {
      let next: FolderState;
      try {
        next = await ctx.host.folderCheck(folder, ctx.signal);
      } catch (err) {
        next = { ...state, reachable: false, problem: err instanceof Error ? err.message : String(err) };
      }
      if (ctx.signal.aborted) return;
      const before = state;
      state = next;
      if (next.reachable !== before.reachable) {
        ctx.emit(next.reachable ? "back" : "away", []);
        // The files of a folder that is back are not those from before.
        if (next.reachable) void refresh(true);
      }
      if (next.reachable !== before.reachable || next.waiting !== before.waiting) ctx.changed?.();
    };

    /** One look at a time: a server that hangs is not asked again meanwhile. */
    const look = (): Promise<void> => {
      looking ??= lookOnce().finally(() => { looking = null; });
      return looking;
    };

    /** Looks now and every few seconds. Only apps that care about it ask the network for it. */
    const watch = (): void => {
      if (watching || ctx.signal.aborted) return;
      watching = true;
      void look();
      ctx.clock.setInterval(() => void look(), LOOK_EVERY_MS, ctx.signal);
    };

    const save = async (what: Pick<FolderSaveSpec, "fileId" | "line">, name: string, into: RuntimeValue): Promise<RuntimeValue> => {
      const place = [datedFolder(newFolder, ctx.clock.now()), formatValue(into ?? "")].filter((p) => p !== "").join("/");
      const got = await ctx.host.folderSave(
        { folder, ...what, name: prefix + name, ...(place ? { into: place } : {}), ...(keep ? { keep } : {}) },
        ctx.signal,
      );
      if (!ctx.signal.aborted) {
        if (got.waiting !== state.waiting) {
          state = { ...state, waiting: got.waiting };
          ctx.changed?.();
        }
        // Something waits, so the folder is away: say so now rather than at the next look.
        if (got.waiting > 0) void look();
        void refresh(what.line !== undefined);
      }
      return makeOk(got.name);
    };

    const choose = async (): Promise<boolean> => {
      let done: boolean;
      try {
        done = await ctx.host.folderChoose(folder, ctx.signal);
      } catch (err) {
        if (!ctx.signal.aborted) ctx.emitToast("error", err instanceof Error ? err.message : String(err));
        return false;
      }
      if (ctx.signal.aborted) return false;
      if (done) await refresh();
      return done;
    };

    const useDefault = async (): Promise<void> => {
      await ctx.host.folderDefault(folder, ctx.signal).catch(() => undefined);
      if (!ctx.signal.aborted) await refresh();
    };

    void refresh();
    if (keep || isWatched(ctx)) watch();
    if (typeof every === "number" && every > 0) {
      ctx.clock.setInterval(() => { if (!running) void refresh(true); }, Math.max(SHORTEST_EVERY_MS, every), ctx.signal);
    }

    const access: FolderAccess = {
      view: () => ({
        path: page.path,
        chosen: page.chosen,
        canChoose: page.canChoose,
        files: page.files,
        count: page.total,
        busy,
        problem,
        loaded,
      }),
      refresh: () => refresh(),
      choose,
      useDefault,
    };

    return {
      folder: access,
      readExpr(prop) {
        switch (prop) {
          case "files":
            return fileValues;
          case "count":
            return page.total;
          case "path":
            return page.path;
          case "chosen":
            return page.chosen;
          case "busy":
            return busy;
          case "problem":
            return problem;
          case "reachable":
            watch();
            return state.reachable;
          case "waiting":
            watch();
            return state.waiting;
          default:
            return null;
        }
      },
      async callAction(action, args): Promise<RuntimeValue> {
        if (ctx.signal.aborted) return null;
        switch (action) {
          case "refresh":
            await refresh();
            return problem === "" ? makeOk(null) : makeErr(makeTagged("Io", [problem]));
          case "choose":
            return choose();
          case "use_default":
            await useDefault();
            return null;
          case "read_text": {
            const file = args[0] ?? null;
            if (!isFileValue(file)) return fileError("there is no file to read");
            try {
              return makeOk(await ctx.host.fileReadText(file.handle.id, MAX_TEXT_BYTES, ctx.signal));
            } catch (err) {
              return fileError(err);
            }
          }
          case "check":
            await look();
            return state.reachable;
          case "make_folder":
            try {
              return makeOk(await ctx.host.folderMake(folder, formatValue(args[0] ?? ""), ctx.signal));
            } catch (err) {
              return fileError(err);
            }
          case "add_line":
            try {
              return await save({ line: formatValue(args[0] ?? "") }, formatValue(args[1] ?? "") || "log.txt", args[2] ?? null);
            } catch (err) {
              return fileError(err);
            }
          case "save":
          case "save_text": {
            const name = formatValue(args[1] ?? "");
            try {
              const what = args[0] ?? null;
              let id: string;
              if (action === "save") {
                if (!isFileValue(what)) return fileError("there is no file to save");
                id = what.handle.id;
              } else {
                const made = await ctx.host.fileCreateText(
                  { scopeId: ctx.scopeId, epoch: ctx.epoch, name: name || "text.txt", text: formatValue(what) },
                  ctx.signal,
                );
                id = made.id;
              }
              if (ctx.signal.aborted) return null;
              return await save({ fileId: id }, name || (isFileValue(what) ? what.handle.name : "text.txt"), args[2] ?? null);
            } catch (err) {
              return fileError(err);
            }
          }
          default:
            return null;
        }
      },
    };
  },
};
