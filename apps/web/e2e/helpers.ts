import { execFileSync } from "node:child_process";
import { expect, type Browser, type Page } from "@playwright/test";
import { teamUrl } from "./test-user";

// The e2e service reaches the test server as ubuntu with the dev key (see AGENTS.md).
export function onTestServer(command: string, input: string) {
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
export function testServerFingerprint() {
  const line = execFileSync("ssh-keygen", ["-lf", process.env.ZILL_TESTSERVER_HOST_KEY!]);
  return line.toString().split(" ")[1];
}

/**
 * Adds a server for the test server through the form, in the team at `teamPath`
 * (/teams/<id>), or else the first team; returns the public key it shows.
 */
export async function addServer(page: Page, name: string, teamPath = "/") {
  await page.goto(teamPath);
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
export async function trustAndBootstrap(page: Page, name: string) {
  await page.getByRole("button", { name: "Check connection" }).click();
  await expect(page.getByRole("textbox", { name: "Host key fingerprint" })).toHaveValue(
    testServerFingerprint(),
  );
  await page.getByRole("button", { name: "Trust and bootstrap" }).click();
  await expect(page.getByRole("heading", { name, exact: true })).toBeVisible();
}

/**
 * A new developer in the team of `ownerPage`, logged in in a browser of their own.
 * They join through the API; e2e/teams.spec.ts covers inviting through the UI.
 */
export async function newDeveloper(
  ownerPage: Page,
  browser: Browser,
  teamId: string,
  account: { name: string; email: string },
) {
  const invite = await ownerPage.request.post(`/api/teams/${teamId}/invites`, {
    data: { role: "developer" },
  });
  expect(invite.status()).toBe(201);
  const { token } = await invite.json();
  const context = await browser.newContext({
    baseURL: new URL(ownerPage.url()).origin,
    storageState: { cookies: [], origins: [] },
  });
  const joined = await context.request.post(`/api/invites/${token}/accept`, {
    data: { ...account, password: "a-developer-password" },
  });
  expect(joined.status()).toBe(200);
  return context;
}
