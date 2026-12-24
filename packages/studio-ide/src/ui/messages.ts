/** A short message about what just happened. */
export interface Message {
  readonly kind: "info" | "error";
  readonly text: string;
}

/** How long good news stays, in ms: longer for a longer text. Errors stay until dismissed. */
export function stayMs(text: string): number {
  return Math.min(12_000, 3500 + text.length * 55);
}
