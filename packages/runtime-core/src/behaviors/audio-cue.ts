import type { BehaviorDefinition } from "../behavior.js";
import { formatValue, isBuiltinEnumValue } from "../value.js";

/** Built-in `AudioCue@1` singleton behavior (`audio.play(Cue.*)` → Rust `rodio`, RFC-001 §10.8). */
export const audioCueBehavior: BehaviorDefinition = {
  kind: "AudioCue",
  version: 1,
  triggers: [],
  actions: ["play"],
  expressions: [],
  create(ctx) {
    return {
      callAction(action, args) {
        if (ctx.signal.aborted || action !== "play") return null;
        const cueVal = args[0] ?? null;
        const cue = isBuiltinEnumValue(cueVal)
          ? cueVal.variant.toLowerCase()
          : formatValue(cueVal).toLowerCase();
        ctx.host.audioPlay(cue);
        ctx.trace.record(ctx.clock.now(), "audio:play", cue);
        return null;
      },
    };
  },
};
