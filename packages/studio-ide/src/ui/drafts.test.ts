import { describe, expect, it } from "vitest";
import { memoryStorage } from "../test-utils.js";
import { clearDraft, DRAFT_MAX, draftKey, draftToOffer, listDrafts, loadDraft, saveDraft, whenLabel } from "./drafts.js";

describe("crash recovery drafts (A-33)", () => {
  it("keys drafts by path, or by name for unsaved documents", () => {
    expect(draftKey({ path: "/w/a.gembarq", name: "a.gembarq" })).toBe("gembarq.studio.draft:/w/a.gembarq");
    expect(draftKey({ path: "", name: "new-app.gembarq" })).toBe("gembarq.studio.draft:untitled:new-app.gembarq");
  });

  it("offers a draft only when it differs from the disk", () => {
    const s = memoryStorage();
    const doc = { path: "/w/a.gembarq", name: "a.gembarq" };
    saveDraft({ ...doc, text: "edited", baseText: "disk", at: 1 }, s);
    expect(draftToOffer({ ...doc, text: "disk" }, s)?.text).toBe("edited");
    expect(draftToOffer({ ...doc, text: "edited" }, s)).toBeNull();
    // The same app, but its servers were not saved (A-73).
    saveDraft({ ...doc, text: "edited", baseText: "disk", servers: "{}", at: 1 }, s);
    expect(draftToOffer({ ...doc, text: "edited" }, s)?.servers).toBe("{}");
    clearDraft(doc, s);
    expect(loadDraft(doc, s)).toBeNull();
  });

  it("keeps the newest few and ignores junk", () => {
    const s = memoryStorage();
    s.setItem("gembarq.studio.draft:/junk", "{");
    for (let i = 0; i < DRAFT_MAX + 3; i++) saveDraft({ path: `/f${i}`, name: `f${i}`, text: "x", baseText: "", at: i }, s);
    const all = listDrafts(s);
    expect(all).toHaveLength(DRAFT_MAX);
    expect(all[0]?.name).toBe(`f${DRAFT_MAX + 2}`);
  });

  it("says when", () => {
    expect(whenLabel(1000, 1000)).toBe("just now");
    expect(whenLabel(0, 5 * 60000)).toBe("5 minutes ago");
    expect(whenLabel(0, 3 * 3600000)).toBe("3 hours ago");
  });
});
