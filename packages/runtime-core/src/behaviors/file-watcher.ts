import type { WatchSubscription } from "@gembarq/host-bridge";
import type { BehaviorDefinition } from "../behavior.js";
import { linkSignal } from "../signal.js";
import { formatValue, makeFileValue, makeTagged } from "../value.js";

let nextWatchId = 1;

/**
 * Built-in `FileWatcher@1` behavior (allowlisted directory watcher with `stable_ms`,
 * RFC-001 §10.6, D-20).
 */
export const fileWatcherBehavior: BehaviorDefinition = {
  kind: "FileWatcher",
  version: 1,
  triggers: ["file_ready", "error"],
  actions: ["start", "stop"],
  expressions: ["watching"],
  create(ctx) {
    const watchKey = formatValue(ctx.props["dir"] ?? "");
    const pattern =
      typeof ctx.props["pattern"] === "string" && ctx.props["pattern"].length > 0
        ? ctx.props["pattern"]
        : undefined;
    const stableMs =
      typeof ctx.props["stable_ms"] === "number" && ctx.props["stable_ms"] >= 0
        ? ctx.props["stable_ms"]
        : 250;
    const rawMode = ctx.props["mode"];
    const mode: "auto" | "native" | "poll" =
      rawMode === "native" || rawMode === "poll" ? rawMode : "auto";

    let watching = false;
    let activeSub: WatchSubscription | null = null;
    let watchController: AbortController | null = null;
    let unlinkWatch: (() => void) | null = null;

    const stop = () => {
      watching = false;
      if (watchController && !watchController.signal.aborted) {
        watchController.abort("watch.stop");
      }
      watchController = null;
      unlinkWatch?.();
      unlinkWatch = null;
      if (activeSub) {
        activeSub.stop();
        activeSub = null;
      }
    };

    const start = () => {
      if (ctx.signal.aborted) return;
      stop();

      const controller = new AbortController();
      const unlink = linkSignal(ctx.signal, controller);
      watchController = controller;
      unlinkWatch = unlink;
      watching = true;

      const watchId = nextWatchId++;
      activeSub = ctx.host.watchStart(
        {
          watchId,
          scopeId: ctx.scopeId,
          epoch: ctx.epoch,
          watchKey,
          stableMs,
          mode,
          ...(pattern !== undefined ? { pattern } : {}),
        },
        (ev) => {
          if (ctx.signal.aborted || controller.signal.aborted) return;
          if (ev.kind === "file_ready") {
            ctx.emit("file_ready", [makeFileValue(ev.file)]);
          } else {
            ctx.emit("error", [makeTagged("IoError", [ev.message])]);
          }
        },
        controller.signal,
      );
    };

    ctx.signal.addEventListener("abort", stop, { once: true });

    return {
      callAction(action) {
        if (action === "start") {
          start();
        } else if (action === "stop") {
          stop();
        }
        return null;
      },
      readExpr(prop) {
        if (prop === "watching") return watching;
        return null;
      },
      dispose: stop,
    };
  },
};
