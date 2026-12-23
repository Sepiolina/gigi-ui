/** Copies `text`; `false` when this window may not use the clipboard. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** Shown when {@link copyText} could not copy. */
export const NO_CLIPBOARD = "The clipboard is not available here. Select the text and copy it.";
