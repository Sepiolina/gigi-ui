import type { FileFilter } from "@gembarq/host-bridge";
import type { BehaviorDefinition } from "../behavior.js";
import {
  formatValue,
  isFileValue,
  isRecordValue,
  makeErr,
  makeFileValue,
  makeOk,
  makeTagged,
  saveOutcomeToValue,
  type RuntimeValue,
} from "../value.js";

const DEFAULT_MAX_TEXT_BYTES = 10 * 1024 * 1024; // 10 MiB safety cap

function parseFilters(raw: RuntimeValue | undefined): FileFilter[] {
  if (!Array.isArray(raw)) return [];
  const out: FileFilter[] = [];
  for (const item of raw) {
    if (!isRecordValue(item)) continue;
    const name = typeof item["name"] === "string" ? item["name"] : "Files";
    const extsRaw = item["extensions"];
    const extensions = Array.isArray(extsRaw)
      ? extsRaw.filter((e): e is string => typeof e === "string")
      : [];
    out.push({ name, extensions });
  }
  return out;
}

/**
 * Built-in `FilePicker@1` behavior (station-scoped native open/save dialogs & text read,
 * RFC-001 §10.5). Only opaque `FileHandle` objects cross the bridge; never raw OS paths.
 */
export const filePickerBehavior: BehaviorDefinition = {
  kind: "FilePicker",
  version: 1,
  triggers: [],
  actions: ["open", "save_as", "read_text"],
  expressions: [],
  create(ctx) {
    const filters = parseFilters(ctx.props["filters"]);
    const multiple = ctx.props["multiple"] === true;

    return {
      async callAction(action, args): Promise<RuntimeValue> {
        if (ctx.signal.aborted) return null;

        if (action === "open") {
          const files = await ctx.host.dialogOpen(
            {
              scopeId: ctx.scopeId,
              epoch: ctx.epoch,
              filters,
              multiple,
            },
            ctx.signal,
          );
          if (ctx.signal.aborted || files === null) return null;
          return files.map(makeFileValue);
        }

        if (action === "save_as") {
          const fileArg = args[0] ?? null;
          const suggestedName = formatValue(args[1] ?? "download");
          if (!isFileValue(fileArg)) {
            return makeErr(makeTagged("IoError", ["save_as requires a valid File handle"]));
          }
          try {
            const outcome = await ctx.host.dialogSaveAs(
              {
                scopeId: ctx.scopeId,
                epoch: ctx.epoch,
                fileId: fileArg.handle.id,
                suggestedName,
                filters,
              },
              ctx.signal,
            );
            return makeOk(saveOutcomeToValue(outcome));
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            return makeErr(makeTagged("IoError", [msg]));
          }
        }

        if (action === "read_text") {
          const fileArg = args[0] ?? null;
          if (!isFileValue(fileArg)) {
            return makeErr(makeTagged("IoError", ["read_text requires a valid File handle"]));
          }
          try {
            const text = await ctx.host.fileReadText(
              fileArg.handle.id,
              DEFAULT_MAX_TEXT_BYTES,
              ctx.signal,
            );
            return makeOk(text);
          } catch (err) {
            const msg = err instanceof Error ? err.message : String(err);
            return makeErr(makeTagged("IoError", [msg]));
          }
        }

        return null;
      },
    };
  },
};
