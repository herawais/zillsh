import { expect, test, type Page } from "@playwright/test";
import { newMember, odoo, sampleAddons } from "./helpers";

// Runs in the "stages" project, last: it takes the project and the main instance
// that e2e/projects.spec.ts deployed, and makes main production.

const project = "sample-addons";
const hostname = (branch: string) => `${branch}-${project}.zill.test`;

test.describe.configure({ mode: "serial" });

let projectPath = "";

/** The instance of `branch`, as the API returns it to the owner. */
async function instanceOf(page: Page, branch: string) {
  const answer = await page.request.get(`/api${projectPath}`);
  expect(answer.ok()).toBe(true);
  const { branches } = (await answer.json()) as { branches: { name: string; instance: { id: string } | null }[] };
  const instance = branches.find((b) => b.name === branch)?.instance;
  expect(instance, `${branch} has an instance`).toBeTruthy();
  return odoo(hostname(branch), instance!.id);
}

/** On a build's page: waits for it to succeed, then for its database line to say `database`. */
async function buildSucceeds(page: Page, branch: string, database: string | RegExp, minutes: number) {
  await expect(page.getByRole("heading", { name: `Build of ${branch}` })).toBeVisible();
  await expect(page.getByText("Succeeded", { exact: true }).filter({ visible: true })).toBeVisible({
    timeout: minutes * 60_000,
  });
  const line = page.getByRole("definition").filter({ visible: true }).filter({ hasText: database });
  await expect(line).toBeVisible();
}

/** The rows of the project page's Branches table, its header first. */
function branchRows(page: Page) {
  return page
    .locator("section")
    .filter({ has: page.getByRole("heading", { name: "Branches" }) })
    .getByRole("row");
}

function branchRow(page: Page, branch: string) {
  return branchRows(page).filter({ has: page.getByRole("cell", { name: branch, exact: true }) });
}

test("an owner makes main production; a staging branch gets a neutralized copy of its data", async ({
  page,
}) => {
  test.setTimeout(30 * 60_000); // a deploy of a new instance takes 4 to 6 minutes, a copy 1 or 2
  const partner = `Stage check ${Date.now()}`;

  await test.step("make main production, typing its name to confirm", async () => {
    await page.goto("/");
    await page.getByRole("link", { name: "Projects" }).click();
    await page.getByRole("link", { name: project, exact: true }).click();
    await expect(page.getByRole("heading", { name: project })).toBeVisible();
    projectPath = new URL(page.url()).pathname;

    await page.getByRole("button", { name: "Actions for main" }).click();
    await page.getByRole("menuitem", { name: "Make production" }).click();
    const dialog = page.getByRole("alertdialog", { name: "Make main production?" });
    const confirm = dialog.getByRole("button", { name: "Make production" });
    await expect(confirm).toBeDisabled();
    await dialog.getByRole("textbox", { name: "Type main to confirm" }).fill("main");
    await confirm.click();
    await expect(dialog).toHaveCount(0);
    await expect(page.getByRole("status").filter({ hasText: "main is now production" })).toBeVisible();
    await expect(branchRow(page, "main")).toContainText("Production");
  });

  await test.step("deploy main: production keeps its database", async () => {
    await branchRow(page, "main").getByRole("button", { name: "Deploy main" }).click();
    await buildSucceeds(page, "main", /^Kept/, 10);
  });

  await test.step("create a record in production's Odoo", async () => {
    const production = await instanceOf(page, "main");
    expect(production.create("res.partner", { name: partner })).toBeGreaterThan(0);
    expect(production.count("res.partner", [["name", "=", partner]])).toBe(1);
    expect(production.param("database.is_neutralized")).not.toBe("true");
  });

  await test.step("a developer's branch, staging, is deployed as development", async () => {
    sampleAddons("branch", "staging");
    await page.goto(projectPath);
    await page.getByRole("textbox", { name: "Branch" }).fill("staging");
    await page.getByRole("button", { name: "Deploy branch" }).click();
    await buildSucceeds(page, "staging", /^Fresh$/, 15);
    await page.getByRole("link", { name: project, exact: true }).click();
    await expect(branchRow(page, "staging")).toContainText("Development");
  });

  await test.step("make staging a staging branch and deploy it: a copy of production", async () => {
    await page.getByRole("button", { name: "Actions for staging" }).click();
    await page.getByRole("menuitem", { name: "Make staging" }).click();
    await expect(page.getByRole("status").filter({ hasText: "staging is now staging" })).toBeVisible();
    await expect(branchRow(page, "staging")).toContainText("Staging");

    await branchRow(page, "staging").getByRole("button", { name: "Deploy staging" }).click();
    await buildSucceeds(page, "staging", `Copied from production (${hostname("main")}), then neutralized`, 10);
  });

  await test.step("the staging instance holds production's record and is neutralized", async () => {
    const staging = await instanceOf(page, "staging");
    expect(staging.count("res.partner", [["name", "=", partner]])).toBe(1);
    expect(staging.param("database.is_neutralized")).toBe("true");
  });
});

test("an admin may change other stages, but cannot make a branch production", async ({ page, browser }) => {
  const teamId = projectPath.split("/")[2];
  await page.goto(projectPath);
  const other = await newMember(page, browser, teamId, { name: "Abe Admin", email: "abe@example.com" }, "admin");
  const adminPage = await other.newPage();
  await adminPage.goto(projectPath);
  await expect(adminPage.getByRole("heading", { name: project })).toBeVisible();

  // Production is the owners' alone: no menu at all on main.
  await expect(branchRow(adminPage, "main").getByRole("button", { name: "Deploy main" })).toBeVisible();
  await expect(adminPage.getByRole("button", { name: "Actions for main" })).toHaveCount(0);

  await adminPage.getByRole("button", { name: "Actions for staging" }).click();
  await expect(adminPage.getByRole("menuitem", { name: "Make development" })).toBeVisible();
  await expect(adminPage.getByRole("menuitem", { name: "Remove branch" })).toBeVisible();
  await expect(adminPage.getByRole("menuitem", { name: /production/i })).toHaveCount(0);
  await other.close();
});

test("branches are grouped by stage, the production branch first with its label", async ({ page }) => {
  // A development branch named before main and staging: listed after both.
  sampleAddons("branch", "feature");
  await page.goto(projectPath);
  await page.getByRole("textbox", { name: "Branch" }).fill("feature");
  await page.getByRole("button", { name: "Deploy branch" }).click();
  await expect(page.getByRole("heading", { name: "Build of feature" })).toBeVisible();
  await page.getByRole("link", { name: project, exact: true }).click();

  const branches = branchRows(page);
  await expect(branches).toHaveCount(4); // the header and three branches
  await expect(branches.nth(1)).toContainText("main");
  await expect(branches.nth(1).getByText("Production", { exact: true })).toBeVisible();
  await expect(branches.nth(2)).toContainText("staging");
  await expect(branches.nth(2).getByText("Staging", { exact: true })).toBeVisible();
  await expect(branches.nth(3)).toContainText("feature");
  await expect(branches.nth(3).getByText("Development", { exact: true })).toBeVisible();
});
