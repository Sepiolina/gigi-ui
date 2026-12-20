import type { KeyEventSource, KeyInputEvent } from "@gembarq/runtime-core";

function isEditableElement(target: EventTarget | null): target is HTMLInputElement | HTMLTextAreaElement {
  if (!target || typeof target !== "object") return false;
  const el = target as { tagName?: string };
  return el.tagName === "INPUT" || el.tagName === "TEXTAREA";
}

/**
 * Browser / WebView DOM adapter implementing [`KeyEventSource`] (RFC-001 §10.7).
 *
 * Captures `keydown` in the capture phase on `document`, extracts physical `KeyboardEvent.code`
 * (layout/Thai-IME safe), and provides pre-burst value snapshot/restore hooks for focused inputs.
 */
export class DomKeyEventSource implements KeyEventSource {
  private readonly doc: Document;
  private readonly win: Window;

  constructor(doc: Document = document, win: Window = window) {
    this.doc = doc;
    this.win = win;
  }

  onKeyDown(listener: (ev: KeyInputEvent) => void): () => void {
    const handler = (raw: KeyboardEvent) => {
      const target = raw.target;
      const editable = isEditableElement(target);
      const adapted: KeyInputEvent = {
        code: raw.code,
        key: raw.key,
        shiftKey: raw.shiftKey,
        ctrlKey: raw.ctrlKey,
        altKey: raw.altKey,
        metaKey: raw.metaKey,
        repeat: raw.repeat,
        targetIsInput: editable,
        ...(editable
          ? {
              getTargetValue: () => target.value,
              setTargetValue: (value: string) => {
                target.value = value;
                target.dispatchEvent(new Event("input", { bubbles: true }));
              },
            }
          : {}),
        preventDefault: () => raw.preventDefault(),
      };
      listener(adapted);
    };

    this.doc.addEventListener("keydown", handler, { capture: true });
    return () => {
      this.doc.removeEventListener("keydown", handler, { capture: true });
    };
  }

  onBlur(listener: () => void): () => void {
    this.win.addEventListener("blur", listener);
    return () => {
      this.win.removeEventListener("blur", listener);
    };
  }
}
