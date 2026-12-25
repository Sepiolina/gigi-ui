/** Mistakes in the text of `<app>.mocks.json`, in the language of Studio, with their place (A-73). */
import { jsonPlace, placeText, type FileMistake } from "@gembarq/mock-sim";
import { message, tr } from "../i18n/index.js";

export function mistakeWords(m: FileMistake): string {
  const text = message(m.text);
  if (m.json) return tr("Line {1}: {2}", m.json.line, text);
  return m.at.length > 0 ? `${placeText(m.at)}: ${text}` : text;
}

/** The place in the text that belongs to a mistake, to put the cursor there. */
export const mistakeOffset = (text: string, m: FileMistake): number => m.json?.offset ?? jsonPlace(text, m.at);
