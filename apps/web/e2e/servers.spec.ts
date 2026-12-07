import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { teamUrl } from "./test-user";

// The e2e service reaches the test server as ubuntu with the dev key (see AGENTS.md).
function onTestServer(command: string, input: string) {
  execFileSync(
    "ssh",
    [
      ...["-i", process.env.ZILL_TESTSERVER_KEY!],
      ...["-o", "UserKnownHostsFile=/keys/known_hosts", "-o", "StrictHostKeyChecking=yes"],
      "ubuntu@testserver",
      command,
    ],
    { input },
  );
}

/** The test server's host key fingerprint, as `ssh-keygen -lf` prints it: SHA256:… */
function testServerFingerprint() {
  const line = execFileSync("ssh-keygen", ["-lf", process.env.ZILL_TESTSERVER_HOST_KEY!]);
  return line.toString().split(" ")[1];
}

/** Adds a server for the test server through the form; returns the public key it shows. */
async function addServer(page: Page, name: string) {
  await page.goto("/");
  await expect(page).toHaveURL(teamUrl);
  await page.getByRole("link", { name: "Servers" }).click();
  await page.getByRole("link", { name: "Add server" }).click();
  await expect(page.getByRole("heading", { name: "Add server" })).toBeVisible();
  await page.getByRole("textbox", { name: "Name", exact: true }).fill(name);
  await page.getByRole("textbox", { name: "Host" }).fill("testserver");
  await expect(page.getByRole("spinbutton", { name: "SSH port" })).toHaveValue("22");
  await page.getByRole("textbox", { name: "SSH user" }).fill("ubuntu");
  await page.getByRole("button", { name: "Add server" }).click();
  return page.getByRole("textbox", { name: "Zill's public key" }).inputValue();
}

/** Checks the connection, compares the fingerprint, then trusts it and bootstraps. */
async function trustAndBootstrap(page: Page, name: string) {
  await page.getByRole("button", { name: "Check connection" }).click();
  await expect(page.getByRole("textbox", { name: "Host key fingerprint" })).toHaveValue(
    testServerFingerprint(),
  );
  await page.getByRole("button", { name: "Trust and bootstrap" }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
}

test("without its key installed, a server ends Unreachable, and deleting it removes it", async ({
  page,
}) => {
  test.setTimeout(4 * 60_000);
  await addServer(page, "no-key");
  await trustAndBootstrap(page, "no-key");

  await expect(page.getByText("Unreachable", { exact: true }).filter({ visible: true })).toBeVisible({ timeout: 2 * 60_000 });
  await expect(page.getByLabel("Run log").filter({ visible: true })).toContainText(/UNREACHABLE|Permission denied/);

  await page.getByRole("button", { name: "Delete server" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "Delete" }).click();
  await expect(page).toHaveURL(/\/servers$/);
  await expect(page.getByRole("heading", { name: "Servers" })).toBeVisible();
  await expect(page.getByRole("link", { name: "no-key" })).toHaveCount(0);
});

test("an owner adds the test server, which bootstraps to Ready; a developer only looks", async ({
  page,
  browser,
  baseURL,
}) => {
  test.setTimeout(10 * 60_000); // a fresh bootstrap takes about three minutes

  await test.step("add the server, install its key over SSH, and confirm the host key", async () => {
    const publicKey = await addServer(page, "web-1");
    onTestServer("mkdir -p ~/.ssh && cat >> ~/.ssh/authorized_keys", `${publicKey}\n`);
    await trustAndBootstrap(page, "web-1");
  });
  const teamId = new URL(page.url()).pathname.split("/")[2];

  await test.step("the log grows on screen, and the server becomes Ready with its facts", async () => {
    const log = page.getByLabel("Run log").filter({ visible: true });
    const shown = async () => ((await log.textContent()) ?? "").replace("Waiting for output…", "").length;
    await expect.poll(shown, { timeout: 60_000 }).toBeGreaterThan(0);
    const first = await shown();
    await expect.poll(shown, { timeout: 60_000 }).toBeGreaterThan(first);

    await expect(page.getByText("Ready", { exact: true }).filter({ visible: true })).toBeVisible({
      timeout: 5 * 60_000,
    });
    for (const label of ["Ubuntu", "PostgreSQL", "Nginx", "uv"]) {
      const fact = page.locator("dt", { hasText: new RegExp(`^${label}$`) }).locator("+ dd");
      await expect(fact).toHaveText(/\d/);
    }
  });

  await test.step("a developer sees the server but no add, bootstrap or delete controls", async () => {
    // The developer joins through the API; e2e/teams.spec.ts covers inviting through the UI.
    const invite = await page.request.post(`/api/teams/${teamId}/invites`, {
      data: { role: "developer" },
    });
    expect(invite.status()).toBe(201);
    const { token } = await invite.json();
    const other = await browser.newContext({ baseURL, storageState: { cookies: [], origins: [] } });
    const joined = await other.request.post(`/api/invites/${token}/accept`, {
      data: { name: "Devi Developer", email: "devi@example.com", password: "a-developer-password" },
    });
    expect(joined.status()).toBe(200);

    const devPage = await other.newPage();
    await devPage.goto(`/teams/${teamId}/servers`);
    await expect(devPage.getByRole("link", { name: "web-1" })).toBeVisible();
    await expect(devPage.getByRole("link", { name: "Add server" })).toHaveCount(0);
    await devPage.getByRole("link", { name: "web-1" }).click();
    await expect(devPage.getByRole("heading", { name: "Facts" })).toBeVisible();
    // The servers list stays in the DOM, hidden, with its own "Ready".
    await expect(devPage.getByText("Ready", { exact: true }).filter({ visible: true })).toBeVisible();
    await expect(
      devPage.getByRole("button", { name: /Bootstrap|Delete|Check connection/ }),
    ).toHaveCount(0);
    await other.close();
  });
});
