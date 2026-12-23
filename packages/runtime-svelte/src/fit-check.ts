import { appArea } from "./scale.js";

/**
 * What does not fit when an app is shown in a window (A-58). Studio shows the layout on every
 * screen size at once and marks these.
 */
export interface FitProblem {
  /** IR id of the widget. */
  readonly widgetId: number;
  readonly kind: string;
  /** `off`: runs past the side of the window. `over`: sticks out of the box or column it is in, over what is next to it. `cut`: its content is wider than its place. `narrow`: too little room to type or choose in. `sideways`: a table that has to be moved sideways. */
  readonly problem: "off" | "over" | "cut" | "narrow" | "sideways";
}

export interface FitReport {
  readonly problems: readonly FitProblem[];
  /** Height of the app in windows: 1 fits, 2 means scrolling to twice the window's height. */
  readonly windows: number;
}

/** Room for about eight letters. */
const NARROW = 96;
/** What each kind shows its text in. */
const TEXT = ".gembarq-btn, .gembarq-heading, .gembarq-text, .gembarq-banner, .gembarq-badge, .gembarq-kv-value, .gembarq-kv-label, .gembarq-dropzone, .gembarq-field-label, .gembarq-panel-title";

/** Reads the layout as it is now. `root` is the app's `.gembarq-root`. */
export function checkFit(root: HTMLElement): FitReport {
  const area = appArea(root);
  const box = (area ?? root).getBoundingClientRect();
  const width = area?.clientWidth ?? innerWidth;
  const height = area?.clientHeight ?? innerHeight;
  // Studio's canvas is drawn smaller than it is laid out.
  const drawn = area && area.offsetWidth > 0 ? box.width / area.offsetWidth : 1;
  const right = box.left + width * drawn;
  const problems: FitProblem[] = [];

  for (const el of root.querySelectorAll<HTMLElement>("[data-widget-id]")) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) continue;
    const found = (problem: FitProblem["problem"]): void => void problems.push({ widgetId: Number(el.dataset["widgetId"]), kind: el.dataset["widgetKind"] ?? "", problem });
    const own = <T extends Element>(selector: string): T[] => [...el.querySelectorAll<T & HTMLElement>(selector)].filter((e) => e.closest("[data-widget-id]") === el);

    // Only the innermost one: a row that is too wide is reported by what sticks out of it.
    const inner = [...el.querySelectorAll("[data-widget-id]")].some((c) => c.getBoundingClientRect().right > right + 1);
    const around = el.parentElement?.closest("[data-widget-id]")?.getBoundingClientRect();
    if (!inner && (r.right > right + 1 || r.left < box.left - 1)) found("off");
    else if (r.right <= right + 1 && around && r.right > around.right + 1) found("over");
    else if (own<HTMLElement>(TEXT).some((e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== "inline")) found("cut");
    else if (own<HTMLElement>(".gembarq-input").some((e) => e.offsetWidth > 0 && e.offsetWidth < NARROW)) found("narrow");
    else if (own<HTMLElement>(".gembarq-table-wrap").some((e) => e.scrollWidth > e.clientWidth + 1)) found("sideways");
  }
  return { problems, windows: height > 0 ? Math.max(1, root.scrollHeight / height) : 1 };
}
