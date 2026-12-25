import type { Page } from "@playwright/test";

/** Waits until nothing slides any more. */
export const atRest = (page: Page): Promise<void> => page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== "running" || a.effect?.getTiming().iterations === Infinity)).then(() => undefined);

/** Controls of the bars that lie on one another, stick out, or went to a second row (A-63). */
export const faults = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const out: string[] = [];
    const shown = (e: Element): boolean => e.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) && e.getBoundingClientRect().width > 1;
    const say = (e: Element): string => (e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 30) || e.className;
    for (const bar of document.querySelectorAll(".topbar, .pane-toolbar, .side-head, .status-bar, .project-tree .tree-filter, .timeline > header, .floating.sp-panel")) {
      if (!shown(bar)) continue;
      const b = bar.getBoundingClientRect();
      const parts = [...bar.querySelectorAll("button, select, input:not([type=checkbox]):not([type=radio])")].filter((e) => shown(e) && !e.closest(".sheet-tabs"));
      parts.forEach((e, i) => {
        const r = e.getBoundingClientRect();
        if (r.right > b.right + 1 || r.left < b.left - 1 || r.bottom > b.bottom + 1 || r.top < b.top - 1) out.push(`${bar.className}: “${say(e)}” sticks out`);
        for (const o of parts.slice(i + 1)) {
          const q = o.getBoundingClientRect();
          if (Math.min(r.right, q.right) - Math.max(r.left, q.left) > 2 && Math.min(r.bottom, q.bottom) - Math.max(r.top, q.top) > 2) out.push(`${bar.className}: “${say(e)}” and “${say(o)}” overlap`);
        }
      });
      if (bar.matches(".pane-toolbar") && b.height > 60) out.push(`${bar.className}: more than one row`);
    }
    return out;
  });
