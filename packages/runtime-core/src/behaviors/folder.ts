import type { FileHandle, FolderPage } from "@gembarq/host-bridge";
import type { BehaviorContext, BehaviorDefinition } from "../behavior.js";
import { formatValue, isFileValue, makeErr, makeFileValue, makeOk, makeTagged, type RuntimeValue } from "../value.js";

/** Most files a folder lists. */
const MAX_SHOW = 5_000;
const DEFAULT_SHOW = 200;
/** Listing a folder more often than this helps nobody and loads network shares. */
const SHORTEST_EVERY_MS = 1_000;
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

/** Built-in `Folder@1` behavior (A-60): the newest files of a folder on the client PC. */
export const folderBehavior: BehaviorDefinition = {
  kind: "Folder",
  version: 1,
  triggers: ["error"],
  actions: ["refresh", "choose", "use_default", "read_text", "save", "save_text"],
  expressions: ["files", "count", "path", "chosen", "busy", "problem"],
  create(ctx: BehaviorContext) {
    const folder = formatValue(ctx.props["folder"] ?? "");
    const pattern = formatValue(ctx.props["pattern"] ?? "").trim();
    const show = ctx.props["show"];
    const every = ctx.props["every"];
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
              const got = await ctx.host.folderSave(folder, id, name || (isFileValue(what) ? what.handle.name : "text.txt"), ctx.signal);
              if (!ctx.signal.aborted) void refresh();
              return makeOk(got);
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
