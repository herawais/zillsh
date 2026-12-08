import { expect, test, type Page } from "@playwright/test";
import { deployBranch, deployFromCard, newMember, odoo, pipelineCard, projectTab, sampleAddons } from "./helpers";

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

/** The cards in one of the pipeline's columns. */
const column = (page: Page, stage: "Development" | "Staging" | "Production") =>
  page.getByRole("region", { name: stage, exact: true }).getByRole("article");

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
    // The card moves to the Production column, with the production card's readings.
    await expect(pipelineCard(page, "main", "Production")).toContainText("Memory");
  });

  await test.step("deploy main: production keeps its database", async () => {
    await deployFromCard(page, "main");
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
    await deployBranch(page, "staging");
    await buildSucceeds(page, "staging", /^Fresh$/, 15);
    await projectTab(page, "Pipeline").click();
    await expect(pipelineCard(page, "staging", "Development")).toContainText("Running");
  });

  await test.step("make staging a staging branch and deploy it: a copy of production", async () => {
    await page.getByRole("button", { name: "Actions for staging" }).click();
    await page.getByRole("menuitem", { name: "Make staging" }).click();
    await expect(page.getByRole("status").filter({ hasText: "staging is now staging" })).toBeVisible();
    await expect(pipelineCard(page, "staging", "Staging")).toBeVisible();

    await deployFromCard(page, "staging");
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

  // Production's stage and removal are the owners' alone: an admin may only deploy main.
  await adminPage.getByRole("button", { name: "Actions for main" }).click();
  await expect(adminPage.getByRole("menuitem")).toHaveText(["Deploy"]);
  await adminPage.keyboard.press("Escape");

  await adminPage.getByRole("button", { name: "Actions for staging" }).click();
  await expect(adminPage.getByRole("menuitem", { name: "Make development" })).toBeVisible();
  await expect(adminPage.getByRole("menuitem", { name: "Remove branch…" })).toBeVisible();
  await expect(adminPage.getByRole("menuitem", { name: /production/i })).toHaveCount(0);
  await other.close();
});

test("branches are grouped by stage: each card in its stage's column, Development to Production", async ({
  page,
}) => {
  sampleAddons("branch", "feature");
  await page.goto(projectPath);
  await deployBranch(page, "feature");
  await projectTab(page, "Pipeline").click();

  await expect(page.getByRole("heading", { level: 2 })).toHaveText([/^Development/, /^Staging/, /^Production/]);
  await expect(column(page, "Development")).toHaveCount(1);
  await expect(pipelineCard(page, "feature", "Development")).toBeVisible();
  await expect(column(page, "Staging")).toHaveCount(1);
  await expect(pipelineCard(page, "staging", "Staging")).toBeVisible();
  await expect(column(page, "Production")).toHaveCount(1);
  await expect(pipelineCard(page, "main", "Production")).toBeVisible();
});
