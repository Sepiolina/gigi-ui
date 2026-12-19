import type { SseSubscription } from "@gembarq/host-bridge";
import type { BehaviorDefinition } from "../behavior.js";
import { linkSignal } from "../signal.js";
import {
  decodeWireValue,
  formatValue,
  httpErrorToValue,
  isSseEndpointValue,
  type RuntimeValue,
} from "../value.js";

let nextStreamId = 1;

/**
 * Built-in `HttpStream@1` behavior (SSE streaming bound to an `SSE` endpoint, RFC-001 §10.3).
 * Decodes incoming event payloads against the endpoint's declared IR item type and closes
 * cleanly on `close()` or scope abort.
 */
export const httpStreamBehavior: BehaviorDefinition = {
  kind: "HttpStream",
  version: 1,
  triggers: ["message", "error", "closed"],
  actions: ["open", "close"],
  expressions: ["open"],
  create(ctx) {
    const sourceProp = ctx.props["source"];
    let isOpen = false;
    let activeSub: SseSubscription | null = null;
    let streamController: AbortController | null = null;
    let unlinkStream: (() => void) | null = null;

    const closeStream = () => {
      isOpen = false;
      if (streamController && !streamController.signal.aborted) {
        streamController.abort("stream.close");
      }
      streamController = null;
      unlinkStream?.();
      unlinkStream = null;
      if (activeSub) {
        activeSub.close();
        activeSub = null;
      }
    };

    const openStream = (args: readonly RuntimeValue[]) => {
      if (ctx.signal.aborted) return;
      closeStream();

      if (!sourceProp || !isSseEndpointValue(sourceProp)) {
        ctx.emit("error", [httpErrorToValue({ tag: "Denied", message: "Invalid HttpStream.source" })]);
        return;
      }

      const api = ctx.ir.apis[sourceProp.api];
      const ep = api?.endpoints[sourceProp.endpoint];
      if (!api || !ep) {
        ctx.emit("error", [httpErrorToValue({ tag: "Network", message: "Unknown SSE endpoint" })]);
        return;
      }

      const meta = ctx.resolveApiRequestMeta(sourceProp.api);
      const paramByName = new Map<string, RuntimeValue>();
      const query: Record<string, string> = {};
      const headers: Record<string, string> = { ...meta.headers };

      for (let i = 0; i < ep.params.length; i++) {
        const param = ep.params[i]!;
        const argVal = args[i] ?? null;
        paramByName.set(param.name, argVal);
        if (param.kind === "query" && argVal !== null) {
          query[param.name] = formatValue(argVal);
        } else if (param.kind === "header" && argVal !== null) {
          headers[param.name] = formatValue(argVal);
        }
      }

      let path = "";
      for (const seg of ep.path) {
        if (seg.seg === "lit") {
          path += seg.text;
        } else {
          path += encodeURIComponent(formatValue(paramByName.get(seg.name) ?? ""));
        }
      }

      const controller = new AbortController();
      const unlink = linkSignal(ctx.signal, controller);
      streamController = controller;
      unlinkStream = unlink;
      isOpen = true;

      const streamId = nextStreamId++;
      activeSub = ctx.host.sseOpen(
        {
          streamId,
          scopeId: ctx.scopeId,
          epoch: ctx.epoch,
          api: api.name,
          endpoint: ep.name,
          path,
          query,
          headers,
          auth: meta.auth,
        },
        (ev) => {
          if (ctx.signal.aborted || controller.signal.aborted) return;
          switch (ev.kind) {
            case "open":
              isOpen = true;
              break;
            case "message": {
              const decoded = decodeWireValue(ev.data, ep.response, ctx.ir, api.json_case);
              if (decoded.ok) {
                ctx.emit("message", [decoded.value]);
              } else {
                ctx.emit("error", [
                  httpErrorToValue({ tag: "Decode", message: decoded.message }),
                ]);
              }
              break;
            }
            case "error":
              ctx.emit("error", [httpErrorToValue(ev.error)]);
              break;
            case "closed":
              isOpen = false;
              activeSub = null;
              ctx.emit("closed", []);
              break;
          }
        },
        controller.signal,
      );
    };

    ctx.signal.addEventListener("abort", closeStream, { once: true });

    return {
      callAction(action, args) {
        if (action === "open") {
          openStream(args);
        } else if (action === "close") {
          closeStream();
        }
        return null;
      },
      readExpr(prop) {
        if (prop === "open") return isOpen;
        return null;
      },
      dispose: closeStream,
    };
  },
};
