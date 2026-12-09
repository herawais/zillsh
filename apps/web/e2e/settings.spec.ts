import { expect, test, type Page } from "@playwright/test";
import { newDeveloper, onTestServer } from "./helpers";
import { adminState, teamUrl } from "./test-user";

// Runs in the "settings" project, after "pipeline" and before "layout": it changes the
// Odoo configuration and Python packages of the staging instance that e2e/stages.spec.ts
// made, while no other playbook runs on the test server. Each settings run restarts it.

const project = "sample-addons";
const branch = "staging";

test.describe.configure({ mode: "serial" });

let settingsPath = "";
let teamId = "";
let instanceId = "";

test.beforeAll(async ({ browser }) => {
  // Opens the instance the way a user does: from the branch on the project page.
  const page = await browser.newPage({ baseURL: process.env.ZILL_E2E_BASE_URL, storageState: adminState });
  await page.goto("/");
  await expect(page).toHaveURL(teamUrl);
  await page.getByRole("link", { name: "Projects" }).click();
  // The Overview lists production instances under their project's name: wait for the list.
  await expect(page.getByRole("heading", { level: 1, name: "Projects" })).toBeVisible();
  await page.getByRole("link", { name: project, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: project })).toBeVisible();
  await page.getByRole("link", { name: branch, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: branch })).toBeVisible();
  const instancePath = new URL(page.url()).pathname;
  settingsPath = `${instancePath}/settings`;
  [, , teamId, , , , instanceId] = instancePath.split("/");
  await page.close();
});

/** Opens the Settings tab and waits until it is hydrated, so what is typed counts as a change. */
async function openSettings(page: Page) {
  await page.goto(settingsPath);
  await expect(page.getByRole("heading", { level: 1, name: branch })).toBeVisible();
  await expect(page.getByRole("button", { name: "Add parameter" })).toBeEnabled();
}

/** Leaves a mark in the page that a reload would wipe, to prove later that none happened. */
async function markPage(page: Page) {
  await page.evaluate(() => ((window as unknown as { zillMark: boolean }).zillMark = true));
  return async () =>
    expect(await page.evaluate(() => (window as unknown as { zillMark?: boolean }).zillMark)).toBe(true);
}

/** The id of the instance's latest settings run, from the API. */
async function lastRunId(page: Page) {
  const answer = await page.request.get(`/api/teams/${teamId}/instances/${instanceId}/settings`);
  expect(answer.ok()).toBe(true);
  return ((await answer.json()) as { lastRun: { id: string } | null }).lastRun?.id;
}

/** A full-page screenshot for the task's notes, kept in test-results/settings/. */
const screenshot = (page: Page, name: string) =>
  page.screenshot({ path: `test-results/settings/${name}.png`, fullPage: true, animations: "disabled" });

const home = () => `/opt/zill/instances/${instanceId}`;
const toast = (page: Page, text: string) =>
  page.getByRole("region", { name: "Updates" }).getByRole("listitem").filter({ hasText: text });

test("an owner sets workers to 2 and a custom parameter, then watches the restart apply them", async ({ page }) => {
  test.setTimeout(5 * 60_000);
  await openSettings(page);
  const odoo = page.getByRole("region", { name: "Odoo configuration" });
  const workers = odoo.getByRole("spinbutton", { name: "Workers", exact: true });
  await expect(workers).toHaveAttribute("placeholder", "0"); // Odoo's default
  await workers.fill("2");
  // Each worker may grow to the hard limit, within the instance's memory limit.
  await expect(odoo.getByText(/2 workers × 2560 MB is 5120 MB: more than that limit/)).toBeVisible();
  await odoo.getByRole("button", { name: "Add parameter" }).click();
  await odoo.getByRole("textbox", { name: "Parameter 1 name" }).fill("db_maxconn");
  await odoo.getByRole("textbox", { name: "Parameter 1 value" }).fill("32");
  await expect(page.getByText("Unsaved changes").filter({ visible: true })).toBeVisible();

  const stillHere = await markPage(page);
  await page.getByRole("button", { name: "Save and restart" }).click();
  const change = page.getByRole("region", { name: "Settings change" });
  await expect(change).toContainText("Applying…");
  await screenshot(page, "pending");
  // Both sections are read-only while it applies.
  await expect(workers).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Extra packages" })).toHaveCount(0);

  await expect(change).toContainText("Settings applied", { timeout: 4 * 60_000 });
  await expect(workers).toHaveValue("2");
  await expect(odoo.getByRole("textbox", { name: "Parameter 1 name" })).toHaveValue("db_maxconn");
  await expect(odoo.getByRole("textbox", { name: "Parameter 1 value" })).toHaveValue("32");
  await expect(toast(page, `Settings applied to ${branch} on ${project}`)).toBeVisible();
  await stillHere();

  // The server runs with them.
  onTestServer(`sudo grep -qx 'workers = 2' ${home()}/odoo.conf && sudo grep -qx 'db_maxconn = 32' ${home()}/odoo.conf`, "");
});

test("an invalid package line shows its error and runs nothing; tabulate==0.9.0 then installs", async ({ page }) => {
  test.setTimeout(5 * 60_000);
  await openSettings(page);
  // The fixture's own requirements.txt, read-only.
  const packages = page.getByRole("region", { name: "Python packages" });
  await expect(packages.getByLabel("The repository's requirements.txt")).toHaveText(/^tabulate==0\.9\.0\s*$/);
  const extra = page.getByRole("textbox", { name: "Extra packages" });
  const runBefore = await lastRunId(page);

  await test.step("an invalid line: its error, on its line", async () => {
    await extra.fill("tabulate==0.9.0\n\n-e git+https://example.com/addons.git");
    await page.getByRole("button", { name: "Save and install" }).click();
    await expect(page.getByText(/^Line 3 must be a package name/).filter({ visible: true })).toBeVisible();
    await expect(extra).toHaveAttribute("aria-invalid", "true");
    await expect(extra).toHaveValue("tabulate==0.9.0\n\n-e git+https://example.com/addons.git"); // kept, to fix
    expect(await lastRunId(page)).toBe(runBefore);
  });

  await test.step("fixed: it installs, following its log", async () => {
    await extra.fill("tabulate==0.9.0");
    await page.getByRole("button", { name: "Save and install" }).click();
    const change = page.getByRole("region", { name: "Settings change" });
    await expect(change).toContainText("Applying…");
    await change.getByRole("button", { name: "View log" }).click();
    await expect(change.getByLabel("Settings run log")).toContainText("Install the Python packages", {
      timeout: 2 * 60_000,
    });
    await expect(change).toContainText("Settings applied", { timeout: 4 * 60_000 });
    await expect(extra).toHaveValue("tabulate==0.9.0");
    await expect(page.getByRole("spinbutton", { name: "Workers", exact: true })).toHaveValue("2"); // the other section's, kept
  });

  // The server records it as the instance's own, besides the repository's.
  onTestServer(`sudo grep -qx 'tabulate==0.9.0' ${home()}/extra-requirements.txt`, "");
  onTestServer(`sudo ${home()}/venv/bin/python -m pip show tabulate | grep -x 'Version: 0.9.0' >/dev/null`, "");
  await screenshot(page, "sections");
});

test("a developer sees the values, without inputs or buttons", async ({ page, browser }) => {
  await page.goto(settingsPath);
  const developer = await newDeveloper(page, browser, teamId, { name: "Sol Settings", email: "sol@example.com" });
  const devPage = await developer.newPage();
  await devPage.goto(settingsPath);
  const odoo = devPage.getByRole("region", { name: "Odoo configuration" });
  await expect(odoo.getByRole("definition").filter({ hasText: /^2$/ })).toBeVisible();
  await expect(odoo.getByRole("cell", { name: "db_maxconn" })).toBeVisible();
  await expect(odoo.getByRole("cell", { name: "32", exact: true })).toBeVisible();
  await expect(devPage.getByRole("region", { name: "Python packages" })).toContainText("tabulate==0.9.0");
  // No inputs on the tab, and no buttons in its two sections.
  const tab = devPage.getByRole("main");
  await expect(tab.getByRole("spinbutton")).toHaveCount(0);
  await expect(tab.getByRole("textbox")).toHaveCount(0);
  await expect(tab.getByRole("combobox")).toHaveCount(0);
  await expect(odoo.getByRole("button")).toHaveCount(0);
  await expect(devPage.getByRole("region", { name: "Python packages" }).getByRole("button")).toHaveCount(0);
  await expect(tab.getByRole("button", { name: /^Save and/ })).toHaveCount(0);
  await expect(devPage.getByText("Only owners and admins can change these settings.").filter({ visible: true })).toHaveCount(2);
  await screenshot(devPage, "developer");
  await developer.close();
});

test("a failed run says why, and the instance keeps its previous settings", async ({ page }) => {
  test.setTimeout(5 * 60_000);
  await openSettings(page);
  const extra = page.getByRole("textbox", { name: "Extra packages" });
  await extra.fill("tabulate==0.9.0\nzillsh-no-such-package==1.0");
  await page.getByRole("button", { name: "Save and install" }).click();
  const change = page.getByRole("region", { name: "Settings change" });
  await expect(change).toContainText("Applying…");

  await expect(change.getByRole("alert")).toContainText("The last change failed", { timeout: 4 * 60_000 });
  await expect(change).toContainText("The instance kept its previous settings");
  await expect(change.getByLabel("Why it failed")).toContainText("zillsh-no-such-package");
  await expect(toast(page, `Settings change for ${branch} on ${project} failed`)).toBeVisible();
  // The previous settings, editable again.
  await expect(extra).toHaveValue("tabulate==0.9.0");
  await expect(page.getByRole("spinbutton", { name: "Workers", exact: true })).toHaveValue("2");
  await screenshot(page, "failed");

  // Odoo still answers, with the settings it had.
  onTestServer(`sudo grep -qx 'workers = 2' ${home()}/odoo.conf && sudo systemctl is-active --quiet zill-odoo@${instanceId}`, "");
});
