import { expect, test, type Locator, type Page } from "@playwright/test";

// Amendment A-35: the Diagrams pane — app map, swimlanes, event flowcharts, state diagrams and
// field orders, drawn from the current text.

const shots = process.env["PR_SCREENSHOTS"];
if (shots) test.use({ deviceScaleFactor: 2, viewport: { width: 1440, height: 860 } });

async function openDiagrams(page: Page, example: string): Promise<void> {
  await page.goto(`/?example=${example}`);
  await expect(page.locator(".doc-name")).toHaveText(example);
  await page.getByRole("tab", { name: "Diagrams" }).click();
  await expect(page.getByRole("region", { name: "Diagrams" })).toBeVisible();
}

async function edit(page: Page, from: string, to: string): Promise<void> {
  await page.evaluate(
    async ([a, b]) => {
      const store = window.__gembarqStudio!.store!;
      await store.replaceText(store.text.replace(a!, b!), "Edit");
    },
    [from, to],
  );
}

const box = (page: Page | Locator, name: string | RegExp) => page.getByRole("button", { name: typeof name === "string" ? new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")) : name });

test("app map and event flowchart follow the code", async ({ page }) => {
  await openDiagrams(page, "mes_station_rest");
  const pane = page.getByRole("region", { name: "Diagrams" });
  const list = pane.getByRole("navigation", { name: "Diagram list" });
  // The list starts on the start screen's diagrams; the app map is under "Whole app".
  await list.getByRole("combobox").selectOption("all");
  await list.getByRole("button", { name: /App map/ }).click();
  await expect(pane.getByRole("heading", { level: 2 })).toHaveText(/app map/i);
  await expect(box(pane, "Screen: Sign in (Login)")).toBeVisible();
  await expect(box(pane, "Screen: Shop floor (ShopFloor)")).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/app-map.png` });

  // Clicking a box selects what it stands for; the details bar offers its code.
  await box(pane, "Screen: Shop floor (ShopFloor)").click();
  await expect(pane.locator(".dg-status")).toContainText("Shop floor (ShopFloor)");
  await expect(page.getByRole("complementary", { name: "Inspector" })).toContainText("ShopFloor");

  // The sign-in event as a flowchart: the API result decides the path.
  await list.getByRole("button", { name: /When the sign in button is pressed/ }).click();
  const decision = box(pane, "Decision: Call Mes.login and check the result");
  await expect(decision).toBeVisible();
  await expect(box(pane, "Go to screen: Go to ShopFloor")).toBeVisible();
  if (shots) await page.screenshot({ path: `${shots}/event-flowchart.png` });

  // Fold the decision: its steps go, a +N badge stays.
  await page.getByRole("button", { name: /^Fold Call Mes.login/ }).click();
  await expect(box(pane, "Go to screen: Go to ShopFloor")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /^Unfold Call Mes.login/ })).toBeVisible();
  await expect(decision).toHaveAccessibleName(/steps folded/);
  if (shots) await page.screenshot({ path: `${shots}/event-folded.png` });
  await pane.getByRole("button", { name: "Unfold all" }).click();
  await expect(box(pane, "Go to screen: Go to ShopFloor")).toBeVisible();

  // The details bar opens the code at that step.
  await box(pane, "Go to screen: Go to ShopFloor").click();
  await pane.getByRole("button", { name: "Show in code" }).click();
  await expect(page.getByRole("region", { name: "Text view" })).toBeVisible();
  await expect(page.locator(".cm-content")).toContainText("goto ShopFloor");

  // Export goes through the host (the memory host records it).
  await pane.getByRole("button", { name: "Export" }).click();
  await page.getByRole("menuitem", { name: /Mermaid text/ }).first().click();
  await expect(page.getByText(/Saved \/exports\/mes_station_rest-event-.*\.mmd/)).toBeVisible();

  // Double-click opens the step's event in the Event Sheet (A-41).
  await box(pane, "Go to screen: Go to ShopFloor").dblclick();
  await expect(page.getByRole("tab", { name: "Events" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("region", { name: "Event Sheet" }).getByRole("listitem", { name: /on sign_in\.click/ })).toHaveClass(/selected/);
});

test("swimlane, state diagram and field order", async ({ page }) => {
  await openDiagrams(page, "mes_station_rest");
  const pane = page.getByRole("region", { name: "Diagrams" });
  const list = pane.getByRole("navigation", { name: "Diagram list" });
  await list.getByRole("combobox").selectOption("ShopFloor");
  await list.getByRole("button", { name: /Who does what/ }).click();
  const names = pane.locator(".dg-lane-names text");
  await expect(names).toContainText(["Operator", "Devices and timers", "Screen (ShopFloor)", "Mes API"]);
  // Repeated sounds in one event are one box with a count.
  await expect(box(pane, "Action: Play the Fail sound ×3")).toHaveCount(1);
  // Scrolled to the scan event, the lane names stay at the left edge.
  await box(pane, "API call: POST /scans (scan)").scrollIntoViewIfNeeded();
  await expect(box(pane, "API call: POST /scans (scan)")).toBeInViewport();
  const viewport = (await pane.locator(".dg-viewport").boundingBox())!;
  expect((await names.first().boundingBox())!.x).toBeLessThan(viewport.x + 40);
  if (shots) await page.screenshot({ path: `${shots}/swimlane.png` });

  await list.getByRole("button", { name: /States of local.phase/ }).click();
  for (const s of ["Idle", "Submitting", "Pass", "Fail"]) await expect(box(pane, `State: ${s}`)).toBeVisible();
  await expect(pane.locator(".dg-edge-label")).toContainText(["submit"]);
  if (shots) await page.screenshot({ path: `${shots}/state.png` });

  await openDiagrams(page, "guided_entry");
  await list.getByRole("combobox").selectOption("SignIn");
  await list.getByRole("button", { name: /Field order/ }).click();
  for (const f of ["Badge", "Line", "PIN"]) await expect(box(pane, `Input: ${f}`)).toBeVisible();
  await expect(pane.locator(".dg-edge-label")).toContainText(["auto", "Backspace", "Enter"]);
  if (shots) await page.screenshot({ path: `${shots}/field-order.png` });
});

test("diagrams update while editing and show problems", async ({ page }) => {
  await openDiagrams(page, "mes_station_rest");
  const pane = page.getByRole("region", { name: "Diagrams" });
  const list = pane.getByRole("navigation", { name: "Diagram list" });
  await list.getByRole("combobox").selectOption("all");
  await list.getByRole("button", { name: /App map/ }).click();
  await expect(box(pane, "Screen: Sign in (Login)")).toBeVisible();
  // Rename the Login title in the code: the map follows.
  await edit(page, 'title = "Sign in"', 'title = "Badge in"');
  await expect(box(pane, "Screen: Badge in (Login)")).toBeVisible();

  // A goto to a screen that does not exist: the event box gets a problem dot.
  await list.getByRole("button", { name: /When the sign in button is pressed/ }).click();
  await edit(page, "goto ShopFloor\n", "goto Nowhere\n");
  await expect(box(pane, /Go to screen: Go to Nowhere, has an error/)).toBeVisible();
  await expect(pane.locator(".dg-problem.error")).toHaveCount(1);
});

test("descriptions go into the code, the diagrams and the exported docs", async ({ page }) => {
  await page.goto("/?example=mes_station_rest");
  await expect(page.getByRole("tree")).toBeVisible();
  // Select the Login screen; its Description box writes `///` lines above it.
  await page.getByRole("tree").getByRole("button", { name: "Login", exact: true }).click();
  const describe = page.getByLabel("Description");
  await describe.fill("Operators badge in here at the start of a shift.");
  await describe.press("Control+Enter");
  await expect
    .poll(() => page.evaluate(() => window.__gembarqStudio?.store?.text ?? ""))
    .toMatch(/\/\/\/ Operators badge in here at the start of a shift\.\n\s*station Login/);
  if (shots) await page.screenshot({ path: `${shots}/description.png` });

  // File → Export docs saves the copy, then writes docs/ next to it.
  await page.getByRole("button", { name: "File" }).click();
  await page.getByRole("menuitem", { name: /Export docs/ }).click();
  // The overview, two screens, the manual for operators and the tests (A-66).
  await expect(page.getByRole("status").filter({ hasText: /Wrote 5 docs pages to docs/ })).toBeVisible();
});

// Amendment A-37: the official style — a classic flowchart that asks yes/no questions.
test("official style asks yes/no questions and is remembered", async ({ page }) => {
  await openDiagrams(page, "mes_station_rest");
  const pane = page.getByRole("region", { name: "Diagrams" });
  const list = pane.getByRole("navigation", { name: "Diagram list" });
  await list.getByRole("button", { name: /When the sign in button is pressed/ }).click();
  const styles = pane.getByRole("radiogroup", { name: "Diagram style" });
  await expect(styles.getByRole("radio", { name: "Modern" })).toBeChecked();
  await styles.getByRole("radio", { name: "Official" }).click();
  await expect(styles.getByRole("radio", { name: "Official" })).toBeChecked();

  // Every decision is a plain question with exactly a Yes and a No.
  await expect(box(pane, "Start: When the sign in button is pressed")).toBeVisible();
  await expect(box(pane, "Decision: Is the badge empty?")).toBeVisible();
  await expect(box(pane, "Decision: Did Mes.login succeed?")).toBeVisible();
  await expect(box(pane, "Decision: Did Mes.login answer with status 401?")).toBeVisible();
  await expect(pane.locator("svg.dg-svg.official")).toBeVisible();
  const labels = await pane.locator(".dg-edge-label").allTextContents();
  expect(labels.length).toBeGreaterThan(0);
  expect(new Set(labels)).toEqual(new Set(["Yes", "No"]));
  await expect(pane.locator(".dg-legend")).toContainText("Yes goes down, No goes right");
  if (shots) await page.screenshot({ path: `${shots}/official-login.png` });

  // The choice stays when another app opens, and a loop reads as "Each item" / "No more items".
  await openDiagrams(page, "tool_batch_processor");
  const pane2 = page.getByRole("region", { name: "Diagrams" });
  await expect(pane2.getByRole("radiogroup", { name: "Diagram style" }).getByRole("radio", { name: "Official" })).toBeChecked();
  const list2 = pane2.getByRole("navigation", { name: "Diagram list" });
  await list2.getByRole("combobox").selectOption("all");
  await list2.getByRole("button", { name: /When the feed closes/ }).click();
  await expect(box(pane2, /^Loop: For each r in rows/)).toBeVisible();
  await expect(pane2.locator(".dg-edge-label", { hasText: "Each item" })).toHaveCount(1);
  await expect(pane2.locator(".dg-edge-label", { hasText: "No more items" })).toHaveCount(1);
  if (shots) await page.screenshot({ path: `${shots}/official-loop.png` });
});
