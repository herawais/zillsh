import { expect, test, type Locator, type Page } from "@playwright/test";
import { adminState, teamUrl } from "./test-user";

// Runs in the "instance" project, after "devtools" and before "stages": it reads the
// development instance of main that e2e/projects.spec.ts deployed (by hand, from a
// fresh database, on build-server) and changes nothing on it.
const project = "sample-addons";

test.describe.configure({ mode: "serial" });

let instancePath = "";
let teamId = "";
let instanceId = "";

/** The record's tab named `name`: a link in its "Sections" navigation. */
const tab = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name, exact: true });

test.beforeAll(async ({ browser }) => {
  // Opens the instance the way a user does: from the branch on the project page.
  const page = await browser.newPage({ baseURL: process.env.ZILL_E2E_BASE_URL, storageState: adminState });
  await page.goto("/");
  await expect(page).toHaveURL(teamUrl);
  await page.getByRole("link", { name: "Projects" }).click();
  await page.getByRole("link", { name: project, exact: true }).click();
  await page.getByRole("link", { name: "main", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "main" })).toBeVisible();
  instancePath = new URL(page.url()).pathname;
  [, , teamId, , , , instanceId] = instancePath.split("/");
  await page.close();
});

test("Overview shows the current build, resources and the instance's activity", async ({ page }) => {
  await page.goto(instancePath);
  await expect(tab(page, "Overview")).toHaveAttribute("aria-current", "page");

  const build = page.getByRole("region", { name: "Current build" });
  await expect(build).toContainText("Succeeded");
  await expect(build).toContainText(/Deployed\s*(just now|\d+ (min|h|d) ago), by hand/);
  await expect(build).toContainText(/Duration\s*(\d+m \d{2}s|\d+s|\d+h \d{2}m)/);
  await expect(build).toContainText("Created fresh");
  await expect(build.getByRole("link", { name: "View log" })).toHaveAttribute("href", /\/builds\/[0-9a-f-]{36}$/);

  const resources = page.getByRole("region", { name: "Resources" });
  await expect(resources.getByRole("link", { name: "build-server" })).toBeVisible();
  await expect(resources).toContainText("17.0, Python 3.10");
  await expect(resources).toContainText(`zill_${instanceId}`);
  await expect(resources.getByRole("meter", { name: "Memory" })).toHaveAttribute(
    "aria-valuetext",
    /of 2 GB$|^No reading/,
  );
  await expect(resources.getByRole("figure", { name: "CPU, last hour" })).toBeVisible();

  const backups = page.getByRole("region", { name: "Backups" });
  await expect(backups).toContainText("Backed up when someone asks.");
  await expect(backups.getByRole("button", { name: "Back up now" })).toBeVisible();

  // T-040 records the build's queueing against the instance; the feed shows it.
  const activity = page.getByRole("complementary", { name: "Activity" });
  await expect(activity).toContainText(`Build of main on ${project} queued`);
});

test("each tab is its own URL and survives a reload", async ({ page }) => {
  await page.goto(instancePath);
  const tabs = page.getByRole("navigation", { name: "Sections" }).getByRole("link");
  await expect
    .poll(() => tabs.allTextContents())
    .toEqual(["Overview", "Builds", "Logs", "Mail", "Shell", "Metrics", "Backups", "Settings"]);

  // What each tab shows, to know the right page is open.
  const shows: [string, string, () => Locator][] = [
    ["Builds", "/builds", () => page.getByRole("row").filter({ hasText: "Succeeded" }).first()],
    ["Logs", "/logs", () => page.getByLabel("Odoo log").filter({ visible: true })],
    ["Mail", "/mail", () => page.getByRole("button", { name: "Refresh" })],
    ["Shell", "/shell", () => page.getByRole("region", { name: "Shell" })],
    ["Metrics", "/metrics", () => page.getByRole("group", { name: "Time range" })],
    ["Backups", "/backups", () => page.getByText("No backups yet.").filter({ visible: true })],
    ["Settings", "/settings", () => page.getByRole("region", { name: "Danger zone" })],
    ["Overview", "", () => page.getByRole("region", { name: "Current build" })],
  ];
  for (const [name, suffix, content] of shows) {
    await test.step(name, async () => {
      await tab(page, name).click();
      await expect(page).toHaveURL(`${instancePath}${suffix}`);
      await expect(tab(page, name)).toHaveAttribute("aria-current", "page");
      await expect(content()).toBeVisible();

      await page.reload();
      await expect(page).toHaveURL(`${instancePath}${suffix}`);
      await expect(tab(page, name)).toHaveAttribute("aria-current", "page");
      await expect(content()).toBeVisible();
    });
  }
});

test("leaving the Shell tab ends the session (input then gets 409)", async ({ page }) => {
  const shellPath = `/api/teams/${teamId}/instances/${instanceId}/shell`;
  const opened = () =>
    page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === shellPath);
  const refusesInput = (sessionId: string) =>
    expect
      .poll(async () => {
        const answer = await page.request.post(`${shellPath}/${sessionId}/input`, {
          data: { data: Buffer.from("true\n").toString("base64") },
        });
        return answer.status();
      })
      .toBe(409);

  await page.goto(instancePath);
  let open = opened();
  await tab(page, "Shell").click();
  const first = ((await (await open).json()) as { sessionId: string }).sessionId;
  await expect(page.getByRole("region", { name: "Shell" })).toContainText("$");

  // Another tab's route: the Shell page's effects are cleaned up, which ends the session.
  const ended = page.waitForResponse(
    (r) => r.request().method() === "DELETE" && new URL(r.url()).pathname === `${shellPath}/${first}`,
  );
  await tab(page, "Logs").click();
  await expect(page).toHaveURL(`${instancePath}/logs`);
  expect((await ended).status()).toBe(204);
  await refusesInput(first);

  // Leaving the page altogether (a reload fires pagehide) ends it too.
  open = opened();
  await tab(page, "Shell").click();
  const second = ((await (await open).json()) as { sessionId: string }).sessionId;
  await expect(page.getByRole("region", { name: "Shell" })).toContainText("$");
  await page.goto("/");
  await refusesInput(second);
});

test('the "⋯" menu lists Remove branch last, in red', async ({ page }) => {
  await page.goto(instancePath);
  const actions = page.locator("[data-page-actions]");
  await expect(actions.getByRole("button", { name: "Deploy" })).toBeVisible();
  await expect(actions.locator("[data-primary-action]")).toHaveText("Open Odoo");
  await expect(actions.locator("[data-primary-action]")).toHaveAttribute("href", /^http:\/\/main-sample-addons\.zill\.test/);

  await page.getByRole("button", { name: "More actions" }).click();
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toHaveText(["Back up now", "Change stage…", "Copy instance URL", "Remove branch…"]);
  const remove = menu.getByRole("menuitem", { name: "Remove branch…" });
  await expect(remove).toHaveAttribute("data-destructive", "");
  // A separator sets it apart, and it is red: its text has more red than green or blue.
  await expect(menu.getByRole("separator")).toHaveCount(1);
  const [red, green, blue] = await remove.evaluate((node) =>
    getComputedStyle(node).color.match(/[\d.]+/g)!.slice(0, 3).map(Number),
  );
  expect(red).toBeGreaterThan(green + 50);
  expect(red).toBeGreaterThan(blue + 50);

  // It asks first, in the same dialog as the danger zone on Settings; nothing is removed here.
  await remove.click();
  const dialog = page.getByRole("alertdialog", { name: "Remove main?" });
  await expect(dialog.getByRole("button", { name: "Remove branch" })).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toBeHidden();

  await tab(page, "Settings").click();
  await page.getByRole("region", { name: "Danger zone" }).getByRole("button", { name: "Remove branch…" }).click();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: "Cancel" }).click();
});
