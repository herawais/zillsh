import { execFileSync } from "node:child_process";
import { expect, test } from "@playwright/test";
import {
  addServer,
  deployBranch,
  newDeveloper,
  onTestServer,
  pipelineCard,
  projectTab,
  sampleAddons,
  trustAndBootstrap,
} from "./helpers";
import { teamUrl } from "./test-user";

// Runs in the "deploy" project, after the others: e2e/servers.spec.ts bootstraps the
// same test server, and two bootstraps at once would fight over its package manager.


// T-018's fixture repository on the test server (see infra/ansible/AGENTS.md).
const fixture = { name: "sample-addons", gitUrl: "git@testserver:/srv/git/sample_addons.git" };
const instanceHost = "main-sample-addons.zill.test";

test.describe.configure({ mode: "serial" });

let projectPath = "";

test("an owner sets the base domain, bootstraps the test server and creates the fixture's project", async ({
  page,
}) => {
  test.setTimeout(15 * 60_000); // the bootstrap takes a few minutes, up to ten

  await test.step("set the team's base domain", async () => {
    await page.goto("/");
    await expect(page).toHaveURL(teamUrl);
    await page.getByRole("link", { name: "Settings" }).click();
    await page.getByRole("textbox", { name: "Base domain" }).fill("zill.test");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Saved.").filter({ visible: true })).toBeVisible();
  });

  await test.step("add and bootstrap the test server", async () => {
    const publicKey = await addServer(page, "build-server");
    onTestServer("mkdir -p ~/.ssh && cat >> ~/.ssh/authorized_keys", `${publicKey}\n`);
    await trustAndBootstrap(page, "build-server");
    // A bootstrap is mostly downloads, which slow down while another test server on
    // this machine downloads too: the wait proves it reaches Ready, not how fast.
    await expect(page.getByText("Ready", { exact: true }).filter({ visible: true })).toBeVisible({
      timeout: 10 * 60_000,
    });
  });

  await test.step("create the project and see its deploy key, webhook URL and secret", async () => {
    await page.getByRole("link", { name: "Projects" }).click();
    await page.getByRole("link", { name: "New project" }).click();
    await expect(page.getByRole("heading", { name: "New project" })).toBeVisible();
    await page.getByRole("textbox", { name: "Name", exact: true }).fill(fixture.name);
    await page.getByRole("textbox", { name: "Git URL" }).fill(fixture.gitUrl);
    await page.getByRole("combobox", { name: "Odoo version" }).selectOption("17.0");
    await page.getByRole("combobox", { name: "Server" }).selectOption({ label: "build-server (ready)" });
    await page.getByRole("button", { name: "Create project" }).click();

    const deployKey = page.getByRole("textbox", { name: "Deploy key" });
    await expect(deployKey).toHaveValue(/^ssh-ed25519 \S+/);
    await expect(page.getByRole("textbox", { name: "Webhook URL" })).toHaveValue(
      /\/api\/webhooks\/git\/[0-9a-f-]{36}$/,
    );
    await expect(page.getByRole("textbox", { name: "Webhook secret" })).toHaveValue(/\S{16,}/);

    // The fixture's git server lets the project fetch with the key Zillsh shows.
    sampleAddons("publish");
    sampleAddons("authorize", await deployKey.inputValue());

    await page.getByRole("link", { name: "Open the project" }).click();
    await expect(page.getByRole("heading", { name: fixture.name })).toBeVisible();
    await expect(page.getByText("No branches yet.").filter({ visible: true })).toBeVisible();
    projectPath = new URL(page.url()).pathname;
  });
});

test("deploying main shows the build's log, then a running instance that serves Odoo's login page", async ({
  page,
}) => {
  // A server's first deploy of Odoo 17.0 takes 10 to 17 minutes here: it clones Odoo and
  // compiles libsass (no aarch64 wheel for Python 3.10), slower while other stacks share
  // the machine. The test proves it succeeds, not how fast.
  test.setTimeout(30 * 60_000);

  await page.goto(projectPath);
  await deployBranch(page, "main");

  const log = page.getByLabel("Build log").filter({ visible: true });
  const shown = async () => ((await log.textContent()) ?? "").replace("Waiting for output…", "").length;
  await expect.poll(shown, { timeout: 2 * 60_000 }).toBeGreaterThan(0);
  // A long task (cloning Odoo) prints nothing for minutes, so compare at the end.
  const first = await shown();
  await expect(page.getByText("Succeeded", { exact: true }).filter({ visible: true })).toBeVisible({
    timeout: 25 * 60_000,
  });
  expect(await shown()).toBeGreaterThan(first);

  await projectTab(page, "Pipeline").click();
  const main = pipelineCard(page, "main", "Development");
  await expect(main).toContainText("Running");
  await expect(main.getByRole("link", { name: "Open Odoo" })).toHaveAttribute("href", `http://${instanceHost}`);

  // The instance answers through the test server's Nginx under its host name.
  const login = execFileSync("curl", ["-s", "-H", `Host: ${instanceHost}`, "http://testserver/web/login"]);
  expect(login.toString()).toMatch(/name="login"/);
});

test("a developer sees the project and its instances but no deploy controls", async ({
  page,
  browser,
}) => {
  await page.goto(projectPath);
  const teamId = projectPath.split("/")[2];
  const other = await newDeveloper(page, browser, teamId, {
    name: "Dana Developer",
    email: "dana@example.com",
  });
  const devPage = await other.newPage();

  await devPage.goto(`/teams/${teamId}/projects`);
  await expect(devPage.getByRole("link", { name: fixture.name })).toBeVisible();
  await expect(devPage.getByRole("link", { name: "New project" })).toHaveCount(0);
  await devPage.getByRole("link", { name: fixture.name }).click();
  await expect(devPage.getByRole("heading", { name: fixture.name })).toBeVisible();
  const main = pipelineCard(devPage, "main", "Development");
  await expect(main.getByRole("link", { name: "Open Odoo" })).toHaveAttribute("href", `http://${instanceHost}`);
  // No "Deploy a branch", and no card menu with Deploy in it.
  await expect(devPage.getByRole("button", { name: /^Deploy/ })).toHaveCount(0);
  await expect(main.getByRole("button", { name: "Actions for main" })).toHaveCount(0);
  // The deploy key is for everyone, to add it to the repository.
  await projectTab(devPage, "Settings").click();
  await expect(devPage.getByRole("textbox", { name: "Deploy key" })).toHaveValue(/^ssh-ed25519 /);
  await expect(devPage.getByRole("button", { name: "Save" })).toHaveCount(0);
  await other.close();
});
