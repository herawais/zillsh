import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname } from "node:path";
import { expect, type Browser, type Locator, type Page } from "@playwright/test";
import { teamUrl } from "./test-user";

/** Runs T-018's fixture script: publish, authorize '<key>', commit ['<message>'] or branch <name>. */
export function sampleAddons(...args: string[]) {
  return execFileSync("../../infra/ansible/tests/sample-addons.sh", args).toString().trim();
}

// The e2e service reaches the test server as ubuntu with the dev key (see AGENTS.md).
// Returns what the command printed.
export function onTestServer(command: string, input = "") {
  return execFileSync(
    "ssh",
    [
      ...["-i", process.env.ZILL_TESTSERVER_KEY!],
      ...["-o", "UserKnownHostsFile=/keys/known_hosts", "-o", "StrictHostKeyChecking=yes"],
      "ubuntu@testserver",
      command,
    ],
    { input },
  ).toString();
}

/**
 * curl to an instance at `url`, its address (http, or https once it has a
 * certificate), through the test server's Nginx, or the cluster's Ingress with
 * `through` "cluster": its host name resolves nowhere. Returns what curl printed.
 */
export function instanceCurl(url: string, path: string, args: string[] = [], through = "testserver") {
  const { protocol, hostname } = new URL(url);
  const target =
    protocol === "https:"
      ? ["-k", "--connect-to", `${hostname}:443:${through}:443`, `https://${hostname}${path}`]
      : ["-H", `Host: ${hostname}`, `http://${through}${path}`];
  return execFileSync("curl", ["-sS", ...args, ...target], { maxBuffer: 64 * 1024 * 1024 }).toString();
}

/** Odoo's JSON-RPC at `/jsonrpc` on the instance at `url`, as instanceCurl reaches it: the answer's result, or its error. */
export function jsonRpc(url: string, service: string, method: string, args: RpcValue[], through?: string) {
  const body = JSON.stringify({ jsonrpc: "2.0", method: "call", params: { service, method, args } });
  return JSON.parse(
    instanceCurl(url, "/jsonrpc", ["-H", "Content-Type: application/json", "--data-binary", body], through),
  ) as { result?: RpcValue; error?: { data?: { message?: string } } };
}

/**
 * Makes Odoo log an error, with its traceback: as admin, a call to `method`,
 * which res.partner doesn't have. Odoo logs "Exception during request
 * handling." at ERROR, then the traceback, whose last line names the method.
 */
export function odooError(url: string, instanceId: string, password: string, method: string) {
  const db = `zill_${instanceId}`;
  const uid = jsonRpc(url, "common", "login", [db, "admin", password]).result;
  if (typeof uid !== "number" || !uid) throw new Error(`Cannot log in to ${url} as admin`);
  const answer = jsonRpc(url, "object", "execute_kw", [db, uid, password, "res.partner", method, [[]]]);
  if (!answer.error?.data?.message?.includes(method)) throw new Error(`Odoo answered ${method}: ${JSON.stringify(answer)}`);
}

/** Who Odoo says the tab's session is, from Odoo itself. */
export function sessionOf(odoo: Page) {
  return odoo.evaluate(async () => {
    const answer = await fetch("/web/session/get_session_info", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", method: "call", params: {} }),
    });
    const { result } = (await answer.json()) as { result: { uid: number; username: string } };
    return { uid: result.uid, username: result.username };
  });
}

/** The test server's host key fingerprint, as `ssh-keygen -lf` prints it: SHA256:… */
export function testServerFingerprint() {
  const line = execFileSync("ssh-keygen", ["-lf", process.env.ZILL_TESTSERVER_HOST_KEY!]);
  return line.toString().split(" ")[1];
}

/**
 * A team of its own, owned by the logged-in user: New team with its name alone, then
 * "Skip for now" on its setup. Leaves the page on the new team's Overview.
 */
export async function newTeam(page: Page, name: string) {
  const create = page.getByRole("button", { name: "Create team" });
  // A form that hydrates after the name is typed takes it for its starting value and
  // keeps Create team disabled. Nothing on the page says when that is: open it again.
  await expect(async () => {
    await page.goto("/teams/new");
    await expect(page.getByRole("button", { name: "Choose a team" })).toBeEnabled();
    await page.getByRole("textbox", { name: "Team name" }).fill(name);
    await expect(create).toBeEnabled({ timeout: 2_000 });
  }).toPass({ timeout: 90_000 });
  await create.click();
  await skipSetup(page, name);
}

/** On a new team's setup, its step 2: "Skip for now" opens the team's Overview. */
export async function skipSetup(page: Page, name: string) {
  await expect(page.getByRole("heading", { level: 1, name: `Set up ${name}` })).toBeVisible();
  // Hydrated once its submit is enabled: before that, a click on Skip does nothing.
  await expect(page.getByRole("button", { name: `Go to ${name}` })).toBeEnabled();
  await page.getByRole("button", { name: "Skip for now" }).click();
  await expect(page).toHaveURL(teamUrl);
  await expect(page.getByRole("button", { name: `Team ${name}` })).toBeVisible();
}

/**
 * Adds a server for the test server through the form, in the team at `teamPath`
 * (/teams/<id>), or else the first team; returns the public key it shows.
 */
export async function addServer(page: Page, name: string, teamPath = "/") {
  await page.goto(teamPath);
  await expect(page).toHaveURL(teamUrl);
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Servers" }).click();
  // An empty team's Overview has an "Add server" link too. Next.js keeps the Overview,
  // hidden but attached, once the list shows: a click that found its link would wait
  // for it forever. Click once the list is the page.
  await expect(page.getByRole("heading", { level: 1, name: "Servers" })).toBeVisible();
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

/** One of an instance's tabs: Overview, Repositories, History, Logs, Mail, Shell, Metrics, Backups, Domains, Database or Settings. */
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
 * On New instance: waits until the page has hydrated, so what is typed next counts
 * as a change. A name typed before that becomes the form's starting value, and
 * Create instance stays disabled. The sidebar's team switcher is disabled until then.
 */
export async function newInstanceHydrated(page: Page) {
  await expect(page.getByRole("button", { name: /^Team / })).toBeEnabled();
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
  // An empty team's Overview has a "New instance" link too: click once the list is the page, as addServer does.
  await expect(page.getByRole("heading", { level: 1, name: "Instances" })).toBeVisible();
  await page.getByRole("link", { name: "New instance" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "New instance" })).toBeVisible();
  await newInstanceHydrated(page);
  await page.getByRole("textbox", { name: "Name", exact: true }).fill(name);
  // Domain follows the name: the host name the instance gets.
  await expect(page.getByRole("textbox", { name: "Domain", exact: true })).toHaveValue(`${name}.zill.test`);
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

/**
 * In an instance's open removal dialog: ticks the boxes for its longest label, both
 * kept and its backups deleted, which a final backup excludes. Returns that button.
 */
export async function longestRemoval(dialog: Locator, name: string) {
  const finalBackup = dialog.getByRole("checkbox", { name: "Take a final backup first" });
  if ((await finalBackup.getAttribute("aria-checked")) === "true") await finalBackup.click();
  for (const box of ["Keep the database", "Keep the filestore", "Delete its backups"]) {
    await dialog.getByRole("checkbox", { name: box }).click();
  }
  const confirm = dialog.getByRole("button", {
    name: `Remove ${name}, keep its database and filestore, delete its backups`,
    exact: true,
  });
  await expect(confirm).toBeVisible();
  return confirm;
}

/**
 * On an instance's record: Back up now… from its "⋯", with its filestore or the
 * database only (decision 0015). Returns the dialog, open, when `shoot` is
 * given, which runs before the choice is sent.
 */
export async function backUpNow(
  page: Page,
  contents: "With filestore" | "Database only" = "With filestore",
  shoot?: () => Promise<void>,
) {
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Back up now…" }).click();
  const dialog = page.getByRole("dialog", { name: /^Back up .+ now$/ });
  await expect(dialog.getByRole("radio", { name: /^With filestore/ })).toBeChecked();
  await dialog.getByRole("radio", { name: new RegExp(`^${contents}`) }).click();
  await expect(dialog.getByRole("radio", { name: new RegExp(`^${contents}`) })).toBeChecked();
  if (shoot) await shoot();
  await dialog.getByRole("button", { name: "Back up now" }).click();
  await expect(dialog).toBeHidden();
}

/**
 * Reads every instance's sizes now, as the daily job does: its job on the
 * engine's queue, with the API's own BullMQ, and waits until the instance at `path` has one. The job also runs when the API
 * starts, before any instance exists, and then once a day.
 */
export async function collectSizes(page: Page, path: string) {
  type Queue = { add(name: string, data: object, options: object): Promise<unknown>; close(): Promise<void> };
  const { Queue } = createRequire("/workspace/apps/api/package.json")("bullmq") as {
    Queue: new (name: string, options: object) => Queue;
  };
  const queue = new Queue("engine", { connection: { host: "redis", port: 6379 } });
  try {
    await queue.add("sizes.collect", {}, { removeOnComplete: true, removeOnFail: true });
  } finally {
    await queue.close();
  }
  await expect
    .poll(async () => ((await (await page.request.get(`/api${path}/database`)).json()) as { sizes: unknown[] }).sizes.length, {
      timeout: 3 * 60_000,
      intervals: [2_000],
    })
    .toBeGreaterThan(0);
}

/** On an instance's record: waits for its status pill to read `status`. */
export async function instanceStatus(page: Page, status: string, minutes: number) {
  await expect(page.locator("[data-page-header]").filter({ visible: true })).toContainText(status, {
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

/** What GET /api/about/update answers in mockUpdate, or "down" while Zillsh restarts. */
export type UpdateAnswer = Record<string, unknown> | "down";

/** Zillsh's own update as the first account sees it on an install with the updater, with v0.2.0 out. */
export const updateAvailable = {
  version: "0.1.0",
  latest: "v0.2.0",
  checkedAt: new Date(Date.now() - 3 * 3600_000).toISOString(),
  updateAvailable: true,
  updatable: true,
  mayUpdate: true,
  status: null as Record<string, unknown> | null,
};

/** The host updater's status.json, for v0.1.0 to v0.2.0. */
export function updaterStatus(state: "running" | "succeeded" | "failed", message: string | null = null) {
  const at = new Date().toISOString();
  return { state, version: "v0.2.0", from: "v0.1.0", startedAt: at, finishedAt: state === "running" ? null : at, message };
}

/**
 * Answers /api/about/update in the browser, in place of the API, which can't update in
 * the dev stack (T-101): GET with `answer()`, failed while it is "down" (counted in
 * `failed`), and POST with a 202 (its bodies kept in `posted`).
 */
export async function mockUpdate(page: Page, answer: () => UpdateAnswer) {
  const calls = { posted: [] as unknown[], failed: 0 };
  await page.route("**/api/about/update", async (route) => {
    if (route.request().method() === "POST") {
      calls.posted.push(route.request().postDataJSON());
      return route.fulfill({
        status: 202,
        json: { version: "v0.2.0", requestedBy: "00000000-0000-4000-8000-000000000000", requestedAt: new Date().toISOString() },
      });
    }
    const now = answer();
    if (now !== "down") return route.fulfill({ json: now });
    calls.failed++;
    return route.abort("connectionrefused");
  });
  return calls;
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

/**
 * Add server's "Create on <provider>" form (T-111), opened from the team's Servers list
 * and filled in: the name, a region and a size, by their ids. It leaves Create server
 * for the caller to press.
 */
export async function fillCreateServer(
  page: Page,
  team: string,
  { provider, name, region, size }: { provider: string; name: string; region: string; size: string },
) {
  await page.goto(`${team}/servers`);
  await expect(page.getByRole("heading", { level: 1, name: "Servers" })).toBeVisible();
  await page.getByRole("link", { name: "Add server" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Add server" })).toBeVisible();
  // A click before the page hydrates chooses nothing: choose until it shows.
  const choice = page.getByRole("radiogroup", { name: "Where" }).getByRole("radio", { name: new RegExp(`^Create on ${provider}`) });
  await expect(async () => {
    await choice.click();
    await expect(choice).toBeChecked({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
  await page.getByRole("textbox", { name: "Name", exact: true }).fill(name);
  // Each list comes from the provider through the API: selectOption waits for the option.
  await page.getByRole("combobox", { name: "Region" }).selectOption(region);
  await page.getByRole("combobox", { name: "Size" }).selectOption(size);
  await expect(page.getByRole("textbox", { name: "Image" })).toHaveValue("Ubuntu 24.04");
}
