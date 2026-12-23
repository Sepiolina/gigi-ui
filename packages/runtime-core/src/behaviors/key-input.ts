import type { BehaviorDefinition, KeyInputEvent } from "../behavior.js";
import type { TimerHandle } from "../clock.js";
import { isBuiltinEnumValue, isRecordValue, type RuntimeValue } from "../value.js";

/**
 * Physical `KeyboardEvent.code` → US QWERTY character lookup table (RFC-001 §10.7, D-09).
 *
 * USB-wedge barcode scanners emit hardware scan codes. Decoding from `KeyboardEvent.code`
 * instead of `KeyboardEvent.key` guarantees deterministic ASCII barcode output even when
 * the workstation's active OS keyboard layout is Thai (Kedmanee/Pattachote) or another IME.
 */
const US_CODE_MAP: Readonly<Record<string, readonly [unshifted: string, shifted: string]>> = {
  // Letters
  KeyA: ["a", "A"],
  KeyB: ["b", "B"],
  KeyC: ["c", "C"],
  KeyD: ["d", "D"],
  KeyE: ["e", "E"],
  KeyF: ["f", "F"],
  KeyG: ["g", "G"],
  KeyH: ["h", "H"],
  KeyI: ["i", "I"],
  KeyJ: ["j", "J"],
  KeyK: ["k", "K"],
  KeyL: ["l", "L"],
  KeyM: ["m", "M"],
  KeyN: ["n", "N"],
  KeyO: ["o", "O"],
  KeyP: ["p", "P"],
  KeyQ: ["q", "Q"],
  KeyR: ["r", "R"],
  KeyS: ["s", "S"],
  KeyT: ["t", "T"],
  KeyU: ["u", "U"],
  KeyV: ["v", "V"],
  KeyW: ["w", "W"],
  KeyX: ["x", "X"],
  KeyY: ["y", "Y"],
  KeyZ: ["z", "Z"],
  // Top-row digits
  Digit0: ["0", ")"],
  Digit1: ["1", "!"],
  Digit2: ["2", "@"],
  Digit3: ["3", "#"],
  Digit4: ["4", "$"],
  Digit5: ["5", "%"],
  Digit6: ["6", "^"],
  Digit7: ["7", "&"],
  Digit8: ["8", "*"],
  Digit9: ["9", "("],
  // Punctuation & symbols
  Minus: ["-", "_"],
  Equal: ["=", "+"],
  BracketLeft: ["[", "{"],
  BracketRight: ["]", "}"],
  Backslash: ["\\", "|"],
  Semicolon: [";", ":"],
  Quote: ["'", '"'],
  Comma: [",", "<"],
  Period: [".", ">"],
  Slash: ["/", "?"],
  Backquote: ["`", "~"],
  Space: [" ", " "],
  // Numpad
  Numpad0: ["0", "0"],
  Numpad1: ["1", "1"],
  Numpad2: ["2", "2"],
  Numpad3: ["3", "3"],
  Numpad4: ["4", "4"],
  Numpad5: ["5", "5"],
  Numpad6: ["6", "6"],
  Numpad7: ["7", "7"],
  Numpad8: ["8", "8"],
  Numpad9: ["9", "9"],
  NumpadSubtract: ["-", "-"],
  NumpadAdd: ["+", "+"],
  NumpadDecimal: [".", "."],
  NumpadDivide: ["/", "/"],
  NumpadMultiply: ["*", "*"],
};

const CODE_TO_DSL_KEY: Readonly<Record<string, string>> = {
  F1: "F1",
  F2: "F2",
  F3: "F3",
  F4: "F4",
  F5: "F5",
  F6: "F6",
  F7: "F7",
  F8: "F8",
  F9: "F9",
  F10: "F10",
  F11: "F11",
  F12: "F12",
  Escape: "Escape",
  Enter: "Enter",
  NumpadEnter: "Enter",
  Tab: "Tab",
  Space: "Space",
  Backspace: "Backspace",
  Delete: "Delete",
  ArrowUp: "ArrowUp",
  ArrowDown: "ArrowDown",
  ArrowLeft: "ArrowLeft",
  ArrowRight: "ArrowRight",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  Backquote: "Backquote",
};

const MODIFIER_CODES = new Set([
  "ShiftLeft",
  "ShiftRight",
  "ControlLeft",
  "ControlRight",
  "AltLeft",
  "AltRight",
  "MetaLeft",
  "MetaRight",
  "CapsLock",
  "NumLock",
]);

/** Maps a physical `KeyboardEvent.code` + `shiftKey` to a US ASCII character, or `null`. */
export function codeToUsChar(code: string, shiftKey = false): string | null {
  const pair = US_CODE_MAP[code];
  if (!pair) return null;
  return shiftKey ? pair[1] : pair[0];
}

/** Maps a physical `KeyboardEvent.code` to a DSL `Key` variant name, or `null`. */
export function codeToDslKey(code: string): string | null {
  return CODE_TO_DSL_KEY[code] ?? null;
}

interface WedgeConfig {
  readonly prefix: string | null;
  readonly suffix: string;
  readonly minLength: number;
  readonly maxGapMs: number;
}

function extractKeyVariant(val: RuntimeValue | undefined): string | null {
  if (val === undefined || val === null) return null;
  if (isBuiltinEnumValue(val) && val.enumName === "Key") return val.variant;
  if (typeof val === "string") return val;
  return null;
}

function parseWedgeConfig(raw: RuntimeValue | undefined): WedgeConfig | null {
  if (!raw || !isRecordValue(raw)) return null;
  const prefix = extractKeyVariant(raw["prefix"]);
  const suffix = extractKeyVariant(raw["suffix"]) ?? "Enter";
  const minLength =
    typeof raw["min_length"] === "number" && raw["min_length"] >= 0
      ? raw["min_length"]
      : prefix !== null
        ? 1
        : 4;
  const maxGapMs =
    typeof raw["max_gap"] === "number" && raw["max_gap"] > 0
      ? raw["max_gap"]
      : prefix !== null
        ? 500
        : 50;
  return { prefix, suffix, minLength, maxGapMs };
}

/**
 * Built-in `KeyInput@1` behavior (RFC-001 §10.7, D-09, D-10):
 * - Window-scoped hotkeys (`F1`–`F12`, `Escape`, `Enter`, etc.)
 * - Deterministic prefix-mode USB-wedge capture (prevents keystrokes leaking into inputs)
 * - Timing-mode USB-wedge fallback with retroactive focused-input value restoration
 * - Physical `KeyboardEvent.code` decoding (Thai/IME layout independent)
 */
export const keyInputBehavior: BehaviorDefinition = {
  kind: "KeyInput",
  version: 1,
  triggers: ["hotkey", "scan"],
  actions: ["clear"],
  expressions: [],
  create(ctx) {
    const hotkeys = new Set<string>();
    const rawHotkeys = ctx.props["hotkeys"];
    if (Array.isArray(rawHotkeys)) {
      for (const item of rawHotkeys) {
        const key = extractKeyVariant(item);
        if (key) hotkeys.add(key);
      }
    }
    const wedge = parseWedgeConfig(ctx.props["wedge"]);

    let capturingPrefix = false;
    let buffer = "";
    let lastKeyAt: number | null = null;
    let preBurstSnapshot: string | null = null;
    let preBurstRestore: ((v: string) => void) | null = null;
    let inactivityTimer: TimerHandle | null = null;

    const clearTimer = () => {
      if (inactivityTimer) {
        inactivityTimer.cancel();
        inactivityTimer = null;
      }
    };

    const clearBuffer = () => {
      capturingPrefix = false;
      buffer = "";
      lastKeyAt = null;
      preBurstSnapshot = null;
      preBurstRestore = null;
      clearTimer();
    };

    const armInactivityTimeout = (ms: number) => {
      clearTimer();
      inactivityTimer = ctx.clock.setTimeout(
        () => {
          clearBuffer();
        },
        ms,
        ctx.signal,
      );
    };

    const handleKeyDown = (ev: KeyInputEvent) => {
      if (ctx.signal.aborted) return;

      // Ignore bare modifier presses so Shift before 'S' doesn't break a scan burst.
      if (MODIFIER_CODES.has(ev.code)) {
        if (capturingPrefix) ev.preventDefault();
        return;
      }

      const dslKey = codeToDslKey(ev.code);

      // 1. Prefix-mode wedge scanner
      if (wedge && wedge.prefix !== null) {
        if (!capturingPrefix && dslKey === wedge.prefix) {
          ev.preventDefault();
          clearBuffer();
          capturingPrefix = true;
          armInactivityTimeout(wedge.maxGapMs);
          return;
        }
        if (capturingPrefix) {
          ev.preventDefault();
          if (dslKey === wedge.suffix) {
            const scanned = buffer;
            clearBuffer();
            if (scanned.length >= wedge.minLength) {
              ctx.emit("scan", [scanned]);
            }
            return;
          }
          const ch = codeToUsChar(ev.code, ev.shiftKey === true);
          if (ch !== null) {
            buffer += ch;
            armInactivityTimeout(wedge.maxGapMs);
          }
          return;
        }
      }

      // 2. Timing-mode wedge scanner (when no prefix is configured)
      if (wedge && wedge.prefix === null) {
        const now = ctx.clock.now();
        if (dslKey === wedge.suffix && buffer.length >= wedge.minLength) {
          if (lastKeyAt !== null && now - lastKeyAt <= wedge.maxGapMs) {
            ev.preventDefault();
            const scanned = buffer;
            // Retroactively restore focused input to pre-burst value (RFC-001 §10.7).
            if (preBurstSnapshot !== null && preBurstRestore !== null) {
              preBurstRestore(preBurstSnapshot);
            }
            clearBuffer();
            ctx.emit("scan", [scanned]);
            return;
          }
          clearBuffer();
        } else {
          const ch = codeToUsChar(ev.code, ev.shiftKey === true);
          if (ch !== null && !ev.ctrlKey && !ev.altKey && !ev.metaKey) {
            if (lastKeyAt !== null && now - lastKeyAt > wedge.maxGapMs) {
              clearBuffer();
            }
            if (buffer.length === 0 && ev.targetIsInput && ev.getTargetValue && ev.setTargetValue) {
              preBurstSnapshot = ev.getTargetValue();
              preBurstRestore = ev.setTargetValue;
            }
            buffer += ch;
            lastKeyAt = now;
            armInactivityTimeout(wedge.maxGapMs * 4);
            // Note: do not preventDefault during timing burst — normal typing still works.
          } else {
            clearBuffer();
          }
        }
      }

      // 3. Window-scoped hotkeys. An open popup takes the keys: Enter presses its button (A-54).
      if (dslKey !== null && hotkeys.has(dslKey) && !ctx.alertOpen?.()) {
        ev.preventDefault();
        ctx.emit("hotkey", [{ $kind: "builtin_enum", enumName: "Key", variant: dslKey }]);
      }
    };

    const unsubKey = ctx.keySource?.onKeyDown(handleKeyDown);
    const unsubBlur = ctx.keySource?.onBlur(clearBuffer);

    const dispose = () => {
      clearBuffer();
      unsubKey?.();
      unsubBlur?.();
    };

    ctx.signal.addEventListener("abort", dispose, { once: true });

    return {
      callAction(action) {
        if (action === "clear") {
          clearBuffer();
        }
        return null;
      },
      dispose,
    };
  },
};
