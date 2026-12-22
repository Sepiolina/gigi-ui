import { expect, test, type Page } from "@playwright/test";

// Amendment A-36: readable errors (help lines, explain pages), strict checks, and the
// small-scope helper. The model server is the memory host's scripted replies.

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2, viewport: { width: 1366, height: 800 } });

function docText(page: Page): Promise<string> {
  return page.evaluate(() => window.__gembarqStudio?.store?.text ?? "");
}

async function replaceText(page: Page, from: string, to: string): Promise<void> {
  await page.evaluate(
    async ([a, b]) => {
      const store = window.__gembarqStudio?.store;
      if (!store) throw new Error("no document");
      if (!store.text.includes(a!)) throw new Error(`not in the document: ${a}`);
      await store.replaceText(store.text.replace(a!, b!), "Edit");
    },
    [from, to],
  );
}

/** Queues the model server's next answers. */
async function scriptReplies(page: Page, replies: string[]): Promise<void> {
  await page.evaluate((r) => {
    const host = window.__gembarqHost as unknown as { chatReplies: string[] };
    host.chatReplies.push(...r);
  }, replies);
}

function chatRequests(page: Page): Promise<{ url: string; messages: { role: string; content: string }[] }[]> {
  return page.evaluate(() => (window.__gembarqHost as unknown as { chatRequests: never[] }).chatRequests);
}

const TICK = `    on banner_reset.tick {
      set local.phase = Phase.Idle
      set local.message = "Scan a serial number"
      reset local.active_item
    }`;

test.beforeEach(async ({ page }) => {
  await page.goto("/?example=mes_station_rest");
  await expect(page.getByRole("tree")).toBeVisible();
});

test("problems say how to fix them, explain their code, and strict checks turn warnings into errors", async ({ page }) => {
  await replaceText(page, 'set local.message = "Scan a serial number"', "set local.message = 3");
  await page.getByRole("button", { name: /Problems: 1 error,/ }).click();
  const problems = page.getByRole("region", { name: "Problems" });
  await expect(problems).toContainText("type mismatch: expected 'String' (text), found 'Int' (a whole number)");
  await expect(problems.locator(".diag-help")).toContainText("Fix: Turn the value into text with interpolation");
  if (shots) await page.screenshot({ path: `${shots}/problems-help.png` });

  await problems.getByRole("button", { name: "What does E2001 mean?" }).click();
  const explain = page.getByRole("dialog", { name: /E2001/ });
  await expect(explain).toContainText("gembarq-c explain E2001");
  await expect(explain.locator("pre").first()).toBeVisible();
  if (shots) await explain.screenshot({ path: `${shots}/explain.png` });
  await explain.getByRole("button", { name: "Close" }).click();
  await expect(explain).toBeHidden();

  // A warning (W5003, an empty handler) stays a warning until strict checks are on.
  await replaceText(page, "set local.message = 3", 'set local.message = "Scan a serial number"');
  await replaceText(page, "    on scanner.hotkey(key) {", "    on refresh.tick {\n    }\n\n    on scanner.hotkey(key) {");
  await expect(page.getByRole("button", { name: /Problems: 0 errors, 1 warning$/ })).toBeVisible();
  const strict = problems.getByRole("checkbox", { name: "Strict checks" });
  await strict.check();
  await expect(page.getByRole("button", { name: /Problems: 1 error, 0 warnings$/ })).toBeVisible();
  await expect(problems).toContainText("W5003");
  await strict.uncheck();
  await expect(page.getByRole("button", { name: /Problems: 0 errors, 1 warning$/ })).toBeVisible();
});

/** The helper is off until it is turned on in About (A-51). */
async function turnHelperOn(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Help", exact: true }).click();
  await page.getByRole("menuitem", { name: "About Gembarq Studio" }).click();
  const about = page.getByRole("dialog", { name: "Gembarq Studio" });
  const box = about.getByRole("checkbox", { name: /^AI helper \(optional\)/ });
  await expect(box).not.toBeChecked();
  await box.check();
  if (shots) await about.screenshot({ path: `${shots}/about.png` });
  await about.getByRole("button", { name: "Close" }).click();
}

test("no AI shows until the helper is turned on in About; the choice is kept", async ({ page }) => {
  const problem = 'set local.message = 3';
  await replaceText(page, 'set local.message = "Scan a serial number"', problem);
  await page.evaluate(() => window.__gembarqStudio?.select("station:ShopFloor/events/2"));
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(inspector).toContainText("Every time the banner reset timer ticks");
  const ask = inspector.getByRole("button", { name: "Ask the helper…" });
  await expect(ask).toHaveCount(0);
  await page.getByRole("tab", { name: "Events" }).click();
  const sheet = page.getByRole("region", { name: "Event Sheet" });
  await sheet.getByRole("button", { name: /^1 error in / }).first().click();
  await expect(sheet.getByRole("button", { name: "What does this mean?" }).first()).toBeVisible();
  await expect(sheet.getByRole("button", { name: "Fix with helper" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator("body")).not.toContainText(/\bAI\b/);

  await turnHelperOn(page);
  await page.evaluate(() => window.__gembarqStudio?.select("station:ShopFloor/events/2"));
  await expect(ask).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem("gembarq.studio.helperOn"))).toBe("1");
});

test("the helper rewrites one event, sends compiler errors back, and applies as one undo step", async ({ page }) => {
  await turnHelperOn(page);
  const before = await docText(page);
  expect(before).toContain(TICK);
  await page.evaluate(() => window.__gembarqStudio?.select("station:ShopFloor/events/2"));
  const inspector = page.getByRole("complementary", { name: "Inspector" });
  await expect(inspector).toContainText("Every time the banner reset timer ticks");

  // The first answer names a sound that does not exist; the second one is right.
  await scriptReplies(page, [
    "```gembarq\non banner_reset.tick {\n  set local.phase = Phase.Idle\n  set local.message = \"Scan a serial number\"\n  reset local.active_item\n  audio.play(Cue.Pas)\n}\n```",
    "Here it is:\n```gembarq\non banner_reset.tick {\n  set local.phase = Phase.Idle\n  set local.message = \"Scan a serial number\"\n  reset local.active_item\n  audio.play(Cue.Pass)\n}\n```",
  ]);
  await inspector.getByRole("button", { name: "Ask the helper…" }).click();
  const dialog = page.getByRole("dialog", { name: "Helper: on banner_reset.tick" });
  await dialog.getByRole("textbox", { name: "What should it do?" }).fill("play the pass sound when the banner resets");
  await dialog.getByRole("button", { name: "Ask", exact: true }).click();

  const attempts = dialog.getByRole("list", { name: "Attempts" });
  await expect(attempts).toContainText("Answer 1: 1 problem, sent back to the model.");
  await expect(attempts).toContainText("Answer 2: the compiler accepts it.");
  await expect(dialog.getByLabel("Changes")).toContainText("audio.play(Cue.Pass)");
  if (shots) await dialog.screenshot({ path: `${shots}/helper.png` });

  // The second request carried the readable error and its suggestion.
  const reqs = await chatRequests(page);
  expect(reqs).toHaveLength(2);
  expect(reqs[0]!.url).toBe("http://localhost:11434/v1");
  expect(reqs[0]!.messages[1]!.content).toContain("local.message: String");
  expect(reqs[1]!.messages.at(-1)!.content).toContain("line 5 of the event: unknown variant 'Pas' on built-in enum 'Cue' (fix: Did you mean Cue.Pass?)");
  // The document is untouched until Apply.
  expect(await docText(page)).toBe(before);

  await dialog.getByRole("button", { name: "Apply" }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => docText(page)).toContain("      reset local.active_item\n      audio.play(Cue.Pass)\n    }");
  await expect(page.getByRole("button", { name: /Problems: 0 errors/ })).toBeVisible();
  await page.locator("body").press("ControlOrMeta+z");
  await expect.poll(() => docText(page)).toBe(before);
});

test("Fix with helper starts from a problem and stops after three failed answers", async ({ page }) => {
  await turnHelperOn(page);
  await replaceText(page, 'set local.message = "Scan a serial number"', "set local.message = 3");
  await page.getByRole("tab", { name: "Events" }).click();
  const sheet = page.getByRole("region", { name: "Event Sheet" });
  await sheet.getByRole("tablist", { name: "Event scope" }).getByRole("tab", { name: /^ShopFloor/ }).click();
  const dot = sheet.getByRole("button", { name: /^1 error in / }).first();
  await dot.click();
  const bad = "```gembarq\non banner_reset.tick {\n  set local.message = 4\n}\n```";
  await scriptReplies(page, [bad, bad, bad]);
  await sheet.getByRole("button", { name: "Fix with helper" }).click();
  const dialog = page.getByRole("dialog", { name: "Helper: on banner_reset.tick" });
  await expect(dialog.getByRole("textbox", { name: "What should it do?" })).toHaveValue(/^Fix this problem: type mismatch/);
  await dialog.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(dialog.getByRole("alert")).toContainText("could not write an event that compiles");
  await expect(dialog.getByRole("list", { name: "Attempts" }).locator(":scope > li")).toHaveCount(3);
  await expect(dialog.getByRole("button", { name: "Apply" })).toHaveCount(0);

  // The model server address must be on this computer.
  await dialog.getByRole("button", { name: /^Model: / }).click();
  const address = dialog.getByRole("textbox", { name: "Address" });
  await address.fill("http://example.com/v1");
  await expect(dialog.getByText("Use a server on this computer")).toBeVisible();
  await expect(dialog.getByRole("button", { name: "Save" })).toBeDisabled();
  await address.fill("http://127.0.0.1:8080/v1");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(dialog.getByRole("button", { name: /^Model: / })).toContainText("http://127.0.0.1:8080/v1");
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
});
