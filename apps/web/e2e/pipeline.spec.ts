import { expect, test, type Page } from "@playwright/test";
import { pipelineCard, projectTab } from "./helpers";
import { adminState, teamUrl } from "./test-user";

// Runs in the "pipeline" project, last: it builds the fixture's branches that
// e2e/projects.spec.ts and e2e/stages.spec.ts deployed (main production, staging
// staging, feature development) while no other playbook runs on the test server.

const project = "sample-addons";

test.describe.configure({ mode: "serial" });

let projectPath = "";

test.beforeAll(async ({ browser }) => {
  const page = await browser.newPage({ baseURL: process.env.ZILL_E2E_BASE_URL, storageState: adminState });
  await page.goto("/");
  await expect(page).toHaveURL(teamUrl);
  await page.getByRole("link", { name: "Projects" }).click();
  // The Overview lists production instances under their project's name: wait for the list.
  await expect(page.getByRole("heading", { level: 1, name: "Projects" })).toBeVisible();
  await page.getByRole("link", { name: project, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: project })).toBeVisible();
  projectPath = new URL(page.url()).pathname;
  await page.close();
});

/** Leaves a mark in the page that a reload would wipe, to prove later that none happened. */
async function markPage(page: Page) {
  await page.evaluate(() => ((window as unknown as { zillMark: boolean }).zillMark = true));
  return async () => {
    expect(new URL(page.url()).pathname).toBe(projectPath);
    expect(await page.evaluate(() => (window as unknown as { zillMark?: boolean }).zillMark)).toBe(true);
  };
}

test("a branch built from another browser context moves from Building to Running on this page without a navigation, with a toast", async ({
  page,
  browser,
}) => {
  test.setTimeout(20 * 60_000); // a development build makes a fresh database: a few minutes
  await page.goto(projectPath);
  const card = pipelineCard(page, "feature", "Development");
  await expect(card).toContainText("Running");
  const stillHere = await markPage(page);

  await test.step("another browser deploys feature from its card", async () => {
    const other = await browser.newContext({ baseURL: process.env.ZILL_E2E_BASE_URL, storageState: adminState });
    const otherPage = await other.newPage();
    await otherPage.goto(projectPath);
    await pipelineCard(otherPage, "feature").getByRole("button", { name: "Actions for feature" }).click();
    await otherPage.getByRole("menuitem", { name: "Deploy", exact: true }).click();
    await expect(otherPage.getByRole("heading", { name: "Build of feature" })).toBeVisible();
    await other.close();
  });

  await expect(card.getByText("Building", { exact: true })).toBeVisible({ timeout: 2 * 60_000 });
  await expect(card.getByText("Running", { exact: true })).toBeVisible({ timeout: 15 * 60_000 });
  await expect(card).toContainText(/Deployed (just now|\d+ min ago)/);
  // The toast, with a link to the build.
  const toast = page.getByRole("region", { name: "Updates" }).getByRole("listitem");
  await expect(toast.filter({ hasText: `Build of feature on ${project} succeeded` })).toBeVisible();
  await expect(page.getByRole("link", { name: `View Build of feature on ${project} succeeded` })).toBeVisible();
  await stillHere();
});

test("a building card shows an indeterminate bar and the current step", async ({ page }) => {
  test.setTimeout(15 * 60_000); // a staging build copies production: a minute or two
  await page.goto(projectPath);
  const card = pipelineCard(page, "staging", "Staging");
  await expect(card).toContainText("Running");

  const queued = await page.request.post(`/api${projectPath}/branches/staging/builds`);
  expect(queued.status()).toBe(202); // queued (docs/api/openapi.json)
  const { id: buildId } = (await queued.json()) as { id: string };

  const bar = card.getByRole("progressbar", { name: "Building" });
  await expect(bar).toBeVisible({ timeout: 2 * 60_000 });
  await expect(bar).not.toHaveAttribute("aria-valuenow"); // it never claims how far along it is
  // The step is a task the build's log names.
  await expect(bar).toHaveAccessibleDescription(/^(?!Starting…$).+/, { timeout: 2 * 60_000 });
  const step = (await bar.evaluate((el) => document.getElementById(el.getAttribute("aria-describedby")!)!.textContent))!;
  const build = await page.request.get(`/api${projectPath}/builds/${buildId}?logOffset=0`);
  expect(((await build.json()) as { log: string }).log).toContain(`${step}]`);
  await expect(card.getByRole("link", { name: "View log" })).toHaveAttribute("href", `${projectPath}/builds/${buildId}`);

  // It ends as it began, now a fresh copy of production.
  await expect(card.getByText("Running", { exact: true })).toBeVisible({ timeout: 10 * 60_000 });
  await expect(bar).toHaveCount(0);
  await expect(card).toContainText(/Copied from production (just now|\d+ min ago)/);
});

test("search narrows the cards to matching branches", async ({ page }) => {
  await page.goto(projectPath);
  const cards = page.getByRole("article");
  await expect(cards).toHaveCount(3);
  await expect(page.getByText("3 branches", { exact: true })).toBeVisible();

  // "/" focuses the search once the pipeline is hydrated, which may come after the
  // header's; an earlier press lands on the page and does nothing.
  const search = page.getByRole("searchbox", { name: "Search branches" });
  await expect(async () => {
    await page.keyboard.press("/");
    await expect(search).toBeFocused({ timeout: 1000 });
  }).toPass();
  await page.keyboard.type("stag");
  await expect(cards).toHaveCount(1);
  await expect(pipelineCard(page, "staging", "Staging")).toBeVisible();
  await expect(page.getByText("1 branch", { exact: true })).toBeVisible();

  await search.fill("no-such-branch");
  await expect(cards).toHaveCount(0);
  await expect(page.getByText("None match")).toHaveCount(3);
  await search.fill("");
  await expect(cards).toHaveCount(3);
});

test("renaming the project saves only when changed, and Cancel restores it", async ({ page }) => {
  await page.goto(projectPath);
  await projectTab(page, "Settings").click();
  const name = page.getByRole("textbox", { name: "Name", exact: true });
  const save = page.getByRole("button", { name: "Save", exact: true });
  await expect(name).toHaveValue(project);
  await expect(save).toBeDisabled();

  await name.fill(`${project}-renamed`);
  await expect(page.getByText("Unsaved changes")).toBeVisible();
  await expect(save).toBeEnabled();
  await page.getByRole("button", { name: "Cancel" }).click();
  await expect(name).toHaveValue(project);
  await expect(save).toBeDisabled();

  await name.fill(`${project}-renamed`);
  await save.click();
  await expect(page.getByText("Saved.").filter({ visible: true })).toBeVisible();
  await expect(save).toBeDisabled();
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(`${project}-renamed`);
  await page.reload();
  await expect(name).toHaveValue(`${project}-renamed`);

  // Back again, with the keyboard: ⌘S or Ctrl+S saves the form.
  await name.fill(project);
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText(project);
  await expect(save).toBeDisabled();
});

test('Remove project is only in the "⋯" menu and the danger zone', async ({ page }) => {
  const teamId = projectPath.split("/")[2];
  const servers = (await (await page.request.get(`/api/teams/${teamId}/servers`)).json()) as { id: string; name: string }[];
  const created = await page.request.post(`/api/teams/${teamId}/projects`, {
    data: {
      name: "throwaway-addons",
      gitUrl: "git@testserver:/srv/git/sample_addons.git",
      odooVersion: "17.0",
      serverId: servers.find((server) => server.name === "build-server")!.id,
    },
  });
  expect(created.status()).toBe(201);
  const throwaway = `/teams/${teamId}/projects/${((await created.json()) as { id: string }).id}`;

  await test.step("on the pipeline: no Remove button, only the last, red item of the ⋯", async () => {
    await page.goto(throwaway);
    await expect(page.getByRole("heading", { level: 1, name: "throwaway-addons" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Remove project/ })).toHaveCount(0);
    await page.getByRole("button", { name: "More actions" }).click();
    await expect(page.getByRole("menuitem")).toHaveText(["Settings", "Remove project…"]);
    await expect(page.getByRole("menuitem", { name: "Remove project…" })).toHaveAttribute("data-destructive", "");
    await page.keyboard.press("Escape");
  });

  await test.step("in Settings: again in the danger zone, the only other place", async () => {
    await projectTab(page, "Settings").click();
    const dangerZone = page.getByRole("region", { name: "Danger zone" });
    await expect(dangerZone.getByRole("button", { name: "Remove project…" })).toBeVisible();
    await expect(page.getByRole("button", { name: /Remove project/ })).toHaveCount(1);
  });

  await test.step("a project with instances is refused, and says why", async () => {
    await page.goto(`${projectPath}/settings`);
    await page.getByRole("region", { name: "Danger zone" }).getByRole("button", { name: "Remove project…" }).click();
    const dialog = page.getByRole("alertdialog", { name: `Remove ${project}?` });
    await dialog.getByRole("textbox", { name: `Type ${project} to confirm` }).fill(project);
    await dialog.getByRole("button", { name: "Remove project", exact: true }).click();
    await expect(dialog.getByRole("alert")).toHaveText("Remove the project's branches with instances first");
    await dialog.getByRole("button", { name: "Cancel" }).click();
  });

  await test.step("the ⋯ item removes a project without instances, after its name is typed", async () => {
    await page.goto(throwaway);
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Remove project…" }).click();
    const dialog = page.getByRole("alertdialog", { name: "Remove throwaway-addons?" });
    const confirm = dialog.getByRole("button", { name: "Remove project", exact: true });
    await expect(confirm).toBeDisabled();
    await dialog.getByRole("textbox", { name: "Type throwaway-addons to confirm" }).fill("throwaway-addons");
    await confirm.click();
    await expect(page).toHaveURL(new RegExp(`/teams/${teamId}/projects$`));
    await expect(page.getByRole("link", { name: project, exact: true })).toBeVisible();
    await expect(page.getByRole("link", { name: "throwaway-addons" })).toHaveCount(0);
  });
});
