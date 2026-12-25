import { BUILTIN_DESCRIPTORS, type ThemeDescriptor } from "@gembarq/ir-types";

/**
 * Colours and corners of the author's own (A-70). An author picks one colour; what goes on it and
 * around it is worked out here, so that words stay readable in every theme. Pure: no DOM.
 */
type Rgb = readonly [number, number, number];

const WHITE: Rgb = [255, 255, 255];
const BLACK: Rgb = [0, 0, 0];
/** What WCAG asks of normal text. */
const READABLE = 4.5;
/** Enough for a line or an edge. */
const VISIBLE = 3;

function parse(text: string): Rgb | null {
  const m = /^#([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(text.trim());
  return m ? [parseInt(m[1]!, 16), parseInt(m[2]!, 16), parseInt(m[3]!, 16)] : null;
}

function hex(c: Rgb): string {
  return `#${c.map((v) => Math.round(v).toString(16).padStart(2, "0")).join("")}`;
}

/** `part` of `b` in `a`. */
function mix(a: Rgb, b: Rgb, part: number): Rgb {
  return [0, 1, 2].map((i) => a[i]! + (b[i]! - a[i]!) * part) as unknown as Rgb;
}

function luminance(c: Rgb): number {
  const [r, g, b] = c.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: Rgb, b: Rgb): number {
  const [x, y] = [luminance(a) + 0.05, luminance(b) + 0.05];
  return x > y ? x / y : y / x;
}

/** How well two colours (`#rrggbb`) can be told apart, from 1 to 21; 0 when one is no colour. */
export function colorContrast(a: string, b: string): number {
  const [x, y] = [parse(a), parse(b)];
  return x && y ? contrast(x, y) : 0;
}

/** `c`, moved towards white or black only as far as it takes to stand out from all of `under`. */
function standOut(c: Rgb, under: readonly Rgb[], needed: number, light: boolean): Rgb {
  const to = light ? WHITE : BLACK;
  for (let step = 0; step <= 20; step++) {
    const out = mix(c, to, step / 20);
    if (under.every((u) => contrast(out, u) >= needed)) return out;
  }
  return to;
}

/** The theme of this name, or the standard one. */
export function themeNamed(id: string | null | undefined): ThemeDescriptor {
  const all = BUILTIN_DESCRIPTORS.themes;
  return all.find((t) => t.id === id) ?? all.find((t) => t.id === "industrial-dark")!;
}

/** The colours of a widget with its own colour, as a tone has them, and `on`: words on `solid`. */
export interface OwnTone {
  readonly bg: string;
  readonly border: string;
  readonly text: string;
  readonly solid: string;
  readonly on: string;
}

/** Works out the colours around `color` in `theme`, or `null` when it is not `#rrggbb`. */
export function ownTone(color: string, theme: ThemeDescriptor): OwnTone | null {
  const solid = parse(color);
  if (!solid) return null;
  const dark = theme.scheme === "dark";
  const under = ["bg", "surface", "surface-alt"].map((part) => parse(theme.colors[part] ?? "")).filter((c): c is Rgb => c !== null);
  const bg = mix(solid, dark ? BLACK : WHITE, dark ? 0.62 : 0.84);
  return {
    solid: hex(solid),
    on: contrast(solid, WHITE) >= READABLE || contrast(solid, WHITE) >= contrast(solid, BLACK) ? "#ffffff" : "#000000",
    bg: hex(bg),
    border: hex(standOut(solid, under, READABLE, dark)),
    text: hex(standOut(mix(solid, dark ? WHITE : BLACK, dark ? 0.8 : 0.55), [bg, ...under], READABLE, dark)),
  };
}

/** {@link ownTone} as custom properties for `style`; `""` when `color` is not a colour. */
export function ownToneStyle(color: string, theme: ThemeDescriptor): string {
  const t = color === "" ? null : ownTone(color, theme);
  return t ? `--tone-bg:${t.bg};--tone-border:${t.border};--tone-text:${t.text};--tone-solid:${t.solid};--tone-on:${t.on};` : "";
}

/** Corner radius of `corners`, in pixels, or `null` when it is not one of the words for it. */
export function cornerRadius(corners: string | null | undefined): number | null {
  return BUILTIN_DESCRIPTORS.corners.find((c) => c.id === corners)?.radius ?? null;
}

/** The main colour and corners of the app's header as custom properties of the root. */
export function appLookStyle(app: { readonly theme?: string | null; readonly color?: string | null; readonly corners?: string | null }): string {
  const theme = themeNamed(app.theme);
  const tone = app.color ? ownTone(app.color, theme) : null;
  const radius = cornerRadius(app.corners);
  let out = "";
  if (tone) {
    const surface = parse(theme.colors["surface"] ?? "") ?? BLACK;
    const page = parse(theme.colors["bg"] ?? "") ?? BLACK;
    // The frame around a field in use, and the edge of a button too close to the page's colour.
    const line = hex(standOut(parse(tone.solid)!, [surface, page], VISIBLE, theme.scheme === "dark"));
    out += `--gembarq-primary:${tone.solid};--gembarq-primary-text:${tone.on};--gembarq-primary-line:${line};--gembarq-title-end:${tone.solid};`;
  }
  if (radius !== null) out += `--gembarq-radius:${radius}px;`;
  return out;
}
