import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { expect, type Browser, type Page } from "@playwright/test";
import { teamUrl } from "./test-user";

/** Runs T-018's fixture script: publish, authorize '<key>', commit ['<message>'] or branch <name>. */
export function sampleAddons(...args: string[]) {
  return execFileSync("../../infra/ansible/tests/sample-addons.sh", args).toString().trim();
}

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
  await page.getByRole("button", { name: "Save", exact: true }).click();
  return page.getByRole("textbox", { name: "Zillsh's public key" }).inputValue();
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

/** One of an instance's tabs: Overview, Repositories, Updates, Logs, Mail, Shell, Metrics, Backups or Settings. */
export function instanceTab(page: Page, name: string) {
  return page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name, exact: true });
}

/** An instance as the specs share it: e2e/instances.spec.ts creates it, the later projects use it. */
export type SharedInstance = { name: string; id: string; path: string; hostname: string; adminPassword: string };

/** Where e2e/instances.spec.ts leaves "shop", the instance the later projects use (git-ignored, as the login is). */
const sharedFile = (name: string) => `e2e/.auth/instance-${name}.json`;

export function saveInstance(instance: SharedInstance) {
  mkdirSync(dirname(sharedFile(instance.name)), { recursive: true });
  writeFileSync(sharedFile(instance.name), JSON.stringify(instance));
}

export function sharedInstance(name: string): SharedInstance {
  return JSON.parse(readFileSync(sharedFile(name), "utf8")) as SharedInstance;
}

/**
 * Creates an instance through New instance, from the team's Instances list: its
 * name, server and Odoo version, and demo data when asked. Reads the admin login
 * from the dialog that shows it once, then Continue opens the instance.
 */
export async function createInstance(
  page: Page,
  { name, server, version = "17.0", demo = false }: { name: string; server: string; version?: string; demo?: boolean },
): Promise<SharedInstance> {
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Instances" }).click();
  await page.getByRole("link", { name: "New instance" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "New instance" })).toBeVisible();
  // Until the form is hydrated, React puts back the empty name typed into it, so type
  // again until the host name preview, which follows the name once hydrated, shows it.
  const preview = page.getByText(`Host name: ${name}.zill.test`).filter({ visible: true });
  await expect(async () => {
    await page.getByRole("textbox", { name: "Name", exact: true }).fill(name);
    await expect(preview).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 60_000 });
  await page.getByRole("combobox", { name: "Server" }).selectOption({ label: server });
  await page.getByRole("combobox", { name: "Odoo version" }).selectOption(version);
  if (demo) await page.getByRole("checkbox", { name: "Demo data" }).click();
  await page.getByRole("button", { name: "Create instance" }).click();

  const dialog = page.getByRole("alertdialog", { name: `Admin login for ${name}` });
  await expect(dialog).toContainText("This is the only time it is shown");
  await expect(dialog.getByRole("textbox", { name: "Login" })).toHaveValue("admin");
  const adminPassword = await dialog.getByRole("textbox", { name: "Password" }).inputValue();
  expect(adminPassword).toMatch(/\S{12,}/);
  await dialog.getByRole("button", { name: "Continue" }).click();

  await expect(page.getByRole("heading", { level: 1, name, exact: true })).toBeVisible();
  const path = new URL(page.url()).pathname;
  return { name, id: path.split("/").pop()!, path, hostname: `${name}.zill.test`, adminPassword };
}

/** On an instance's record: waits for its status pill to read `status`. */
export async function instanceStatus(page: Page, status: string, minutes: number) {
  await expect(page.locator("[data-record-header]").filter({ visible: true })).toContainText(status, {
    timeout: minutes * 60_000,
  });
}

/** On an update's page: waits for it to succeed. */
export async function updateSucceeds(page: Page, minutes: number) {
  const summary = page.getByRole("region", { name: "Update", exact: true });
  await expect(summary).toBeVisible();
  await expect(summary.getByText("Succeeded", { exact: true })).toBeVisible({ timeout: minutes * 60_000 });
}

/**
 * On an instance's Repositories tab: attaches `url` at `branch` through the
 * dialog's first view, and returns its second view with the deploy key.
 */
export async function attachRepository(
  page: Page,
  { url, branch = "main", updateOnPush }: { url: string; branch?: string; updateOnPush?: boolean },
) {
  await page.getByRole("button", { name: "Attach repository" }).click();
  const first = page.getByRole("dialog", { name: "Attach a repository" });
  await first.getByRole("radio", { name: /^Addons/ }).click();
  await first.getByRole("textbox", { name: "URL" }).fill(url);
  await first.getByRole("textbox", { name: "Branch" }).fill(branch);
  const push = first.getByRole("switch", { name: "Update on push" });
  if (updateOnPush !== undefined && (await push.getAttribute("aria-checked")) !== String(updateOnPush)) await push.click();
  await first.getByRole("button", { name: "Attach", exact: true }).click();
  const second = page.getByRole("dialog", { name: /^Give Zillsh access to / });
  await expect(second.getByRole("textbox", { name: "Deploy key" })).toHaveValue(/^ssh-ed25519 \S+/);
  return second;
}

/**
 * A new developer in the team of `ownerPage`, logged in in a browser of their own.
 * They join through the API; e2e/teams.spec.ts covers inviting through the UI.
 */
export function newDeveloper(
  ownerPage: Page,
  browser: Browser,
  teamId: string,
  account: { name: string; email: string },
) {
  return newMember(ownerPage, browser, teamId, account, "developer");
}

/** Like newDeveloper, with the role given. */
export async function newMember(
  ownerPage: Page,
  browser: Browser,
  teamId: string,
  account: { name: string; email: string },
  role: "admin" | "developer",
) {
  const invite = await ownerPage.request.post(`/api/teams/${teamId}/invites`, {
    data: { role },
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

type RpcValue = string | number | boolean | RpcValue[] | { [key: string]: RpcValue };

function rpcValue(value: RpcValue): string {
  if (typeof value === "number") return `<value><int>${value}</int></value>`;
  if (typeof value === "boolean") return `<value><boolean>${value ? 1 : 0}</boolean></value>`;
  if (typeof value === "string") {
    const text = value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    return `<value><string>${text}</string></value>`;
  }
  if (Array.isArray(value)) return `<value><array><data>${value.map(rpcValue).join("")}</data></array></value>`;
  const members = Object.entries(value).map(([name, member]) => `<member><name>${name}</name>${rpcValue(member)}</member>`);
  return `<value><struct>${members.join("")}</struct></value>`;
}

/** Calls Odoo's XML-RPC through the test server's Nginx under `hostname`; returns a scalar answer as text. */
function xmlRpc(hostname: string, service: "common" | "object", method: string, params: RpcValue[]) {
  const call = `<?xml version="1.0"?><methodCall><methodName>${method}</methodName><params>${params
    .map((param) => `<param>${rpcValue(param)}</param>`)
    .join("")}</params></methodCall>`;
  const answer = execFileSync(
    "curl",
    ["-sSf", "-H", `Host: ${hostname}`, "-H", "Content-Type: text/xml", "--data-binary", "@-", `http://testserver/xmlrpc/2/${service}`],
    { input: call },
  ).toString();
  const fault = answer.match(/<name>faultString<\/name>\s*<value>\s*(?:<string>)?([^<]*)/);
  if (fault) throw new Error(`Odoo answered ${method} with a fault: ${fault[1]}`);
  const value = answer.match(/<params>\s*<param>\s*<value>\s*(?:<(\w+)>([^<]*)<\/\1>|([^<]*)<\/value>)/);
  if (!value) throw new Error(`Odoo's answer to ${method} is not a single value: ${answer}`);
  return value[2] ?? value[3];
}

/**
 * Odoo's external API on instance `instanceId`, served under `hostname`, as its
 * admin, with the password New instance showed once (a copied database keeps its
 * source's). Its database is zill_<instance id>.
 */
export function odoo(hostname: string, instanceId: string, password: string) {
  const db = `zill_${instanceId}`;
  const uid = Number(xmlRpc(hostname, "common", "login", [db, "admin", password]));
  if (!uid) throw new Error(`Cannot log in to ${hostname} as admin`);
  const execute = (model: string, method: string, args: RpcValue[]) =>
    xmlRpc(hostname, "object", "execute_kw", [db, uid, password, model, method, args]);
  return {
    create: (model: string, values: Record<string, RpcValue>) => Number(execute(model, "create", [values])),
    count: (model: string, domain: RpcValue[]) => Number(execute(model, "search_count", [domain])),
    /** A system parameter's value, or "0" (False) when it is not set. */
    param: (key: string) => execute("ir.config_parameter", "get_param", [key]),
  };
}
