import { execFileSync } from "node:child_process";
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

/** One of a project's tabs: Pipeline, Builds, Backups, Activity or Settings. */
export function projectTab(page: Page, name: string) {
  return page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name, exact: true });
}

/** A branch's card on the project's pipeline, in the column of `stage` when it is given. */
export function pipelineCard(page: Page, branch: string, stage?: "Development" | "Staging" | "Production") {
  const scope = stage ? page.getByRole("region", { name: stage, exact: true }) : page;
  return scope.getByRole("article", { name: branch, exact: true });
}

/** On a project's page: deploys `branch` by name with the header's "Deploy a branch", and waits for its build. */
export async function deployBranch(page: Page, branch: string) {
  await page.getByRole("button", { name: "Deploy a branch" }).click();
  const dialog = page.getByRole("dialog", { name: "Deploy a branch" });
  await dialog.getByRole("combobox", { name: "Branch" }).fill(branch);
  await dialog.getByRole("button", { name: "Deploy", exact: true }).click();
  await expect(page.getByRole("heading", { name: `Build of ${branch}` })).toBeVisible();
}

/** On a project's pipeline: deploys `branch` from its card's "⋯", and waits for its build. */
export async function deployFromCard(page: Page, branch: string) {
  await pipelineCard(page, branch).getByRole("button", { name: `Actions for ${branch}` }).click();
  await page.getByRole("menuitem", { name: "Deploy", exact: true }).click();
  await expect(page.getByRole("heading", { name: `Build of ${branch}` })).toBeVisible();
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
 * Odoo's external API on instance `instanceId`, served under `hostname`, as the
 * admin a fresh database has (admin / admin). Its database is zill_<instance id>.
 */
export function odoo(hostname: string, instanceId: string) {
  const db = `zill_${instanceId}`;
  const uid = Number(xmlRpc(hostname, "common", "login", [db, "admin", "admin"]));
  if (!uid) throw new Error(`Cannot log in to ${hostname} as admin`);
  const execute = (model: string, method: string, args: RpcValue[]) =>
    xmlRpc(hostname, "object", "execute_kw", [db, uid, "admin", model, method, args]);
  return {
    create: (model: string, values: Record<string, RpcValue>) => Number(execute(model, "create", [values])),
    count: (model: string, domain: RpcValue[]) => Number(execute(model, "search_count", [domain])),
    /** A system parameter's value, or "0" (False) when it is not set. */
    param: (key: string) => execute("ir.config_parameter", "get_param", [key]),
  };
}
