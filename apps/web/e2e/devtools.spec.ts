import { execFileSync } from "node:child_process";
import { expect, test, type Page } from "@playwright/test";
import { newDeveloper } from "./helpers";
import { adminState, teamUrl } from "./test-user";

// Runs in the "devtools" project, after "deploy": e2e/projects.spec.ts deploys the
// fixture's main branch at Odoo 17.0, and these tests use that development instance.
const project = "sample-addons";
const instanceHost = "main-sample-addons.zill.test";

// The instance's host name resolves nowhere; the browser reaches it through the test
// server's Nginx, like `curl -H 'Host: …' http://testserver` does.
test.use({ launchOptions: { args: [`--host-resolver-rules=MAP ${instanceHost} testserver`] } });
test.describe.configure({ mode: "serial" });

let instancePath = "";
let teamId = "";
let projectId = "";
let instanceId = "";

/** The instance record's tabs: links in its "Sections" navigation, each its own URL. */
const sections = (page: Page) => page.getByRole("navigation", { name: "Sections" });
const tab = (page: Page, name: string) => sections(page).getByRole("link", { name, exact: true });
const tabNames = (page: Page) => sections(page).getByRole("link").allTextContents();
/** The stage pill in the page header. */
const stageShown = (page: Page, stage: string) =>
  expect(page.locator("[data-page-header]").filter({ visible: true })).toContainText(stage);

test.beforeAll(async ({ browser }) => {
  // Opens the instance's page the way a user does: from the branch on the project page.
  const page = await browser.newPage({ baseURL: process.env.ZILL_E2E_BASE_URL, storageState: adminState });
  await page.goto("/");
  await expect(page).toHaveURL(teamUrl);
  await page.getByRole("link", { name: "Projects" }).click();
  await page.getByRole("link", { name: project, exact: true }).click();
  await page.getByRole("link", { name: "main", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "main", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: instanceHost })).toBeVisible();
  instancePath = new URL(page.url()).pathname;
  [, , teamId, , projectId, , instanceId] = instancePath.split("/");
  await page.close();
});

test("the Log tab shows Odoo's startup lines, and new lines as they come", async ({ page }) => {
  await page.goto(instancePath);
  await tab(page, "Logs").click();
  await expect(tab(page, "Logs")).toHaveAttribute("aria-current", "page");
  const log = page.getByLabel("Odoo log").filter({ visible: true });
  await expect(log).toContainText(/odoo: Odoo version 17\.0/);
  await expect(log).toContainText(/odoo\.service\.server: HTTP service \(werkzeug\) running on/);

  // A request to the instance appears without a reload: the tab asks every 2 seconds.
  const marker = `zill-e2e-${Date.now()}`;
  execFileSync("curl", ["-s", "-o", "/dev/null", "-H", `Host: ${instanceHost}`, `http://testserver/web/login?${marker}`]);
  await expect(log).toContainText(marker);
});

test("a password reset requested on the instance's login page appears in the Mail tab, and opens", async ({
  page,
}) => {
  test.setTimeout(5 * 60_000);

  await test.step("install Odoo's Signup module, which brings the password reset", async () => {
    // The fixture's database has base and zill_sample only, without mail, so Odoo's
    // auto-installed auth_signup (and its /web/reset_password) is missing. A
    // development instance has demo data, so admin's password is "admin".
    await page.goto(`http://${instanceHost}/web/login`);
    const rpc = (path: string, params: object) =>
      page.evaluate(
        async ([path, params]) => {
          const answer = await fetch(path, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ jsonrpc: "2.0", params }),
          });
          const body = await answer.json();
          if (body.error) throw new Error(JSON.stringify(body.error));
          return body.result;
        },
        [path, params] as const,
      );
    const call = (method: string, args: unknown[]) =>
      rpc(`/web/dataset/call_kw/ir.module.module/${method}`, {
        model: "ir.module.module",
        method,
        args,
        kwargs: {},
      });
    await rpc("/web/session/authenticate", { db: `zill_${instanceId}`, login: "admin", password: "admin" });
    const missing: number[] = await call("search", [[["name", "=", "auth_signup"], ["state", "!=", "installed"]]]);
    if (missing.length > 0) await call("button_immediate_install", [missing]);
    await rpc("/web/session/destroy", {});
  });

  await test.step("request a password reset on Odoo's login page", async () => {
    await page.goto(`http://${instanceHost}/web/login`);
    await page.getByRole("link", { name: "Reset Password" }).click();
    await page.getByRole("textbox", { name: "Your Email" }).fill("admin");
    await page.getByRole("button", { name: "Reset Password" }).click();
    await expect(page.getByText("Password reset instructions sent to your email")).toBeVisible();
  });

  await test.step("find it in the Mail tab and open it", async () => {
    await page.goto(instancePath);
    await tab(page, "Mail").click();
    // Sent to admin's address, which comes from Odoo's demo data.
    const message = page
      .getByRole("row")
      .filter({ hasText: "admin@yourcompany.example.com" })
      .getByRole("button", { name: "Password reset" })
      .first();
    await expect(async () => {
      await page.getByRole("button", { name: "Refresh" }).click();
      await expect(message).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 60_000 });
    await message.click();
    await expect(page.getByRole("heading", { level: 3, name: "Password reset" })).toBeVisible();

    // The HTML is in a sandboxed frame, without scripts or same-origin.
    const frame = page.locator("iframe[title^='Message:']");
    await expect(frame).toHaveAttribute("sandbox", "");
    await expect(frame.contentFrame().getByText(/reset/i).first()).toBeVisible();
    await page.getByRole("tab", { name: "Text" }).click();
    await expect(page.getByText(/reset_password/).filter({ visible: true })).toBeVisible();
  });
});

test("in the Shell tab, whoami shows the instance's user; leaving the tab or the page ends the session", async ({
  page,
}) => {
  const shellPath = `/api/teams/${teamId}/instances/${instanceId}/shell`;
  const opened = () =>
    page.waitForResponse((r) => r.request().method() === "POST" && new URL(r.url()).pathname === shellPath);
  const ended = (sessionId: string) =>
    page.waitForResponse(
      (r) => r.request().method() === "DELETE" && new URL(r.url()).pathname === `${shellPath}/${sessionId}`,
    );
  /** Once a session has ended, its input is refused. */
  const refusesInput = (sessionId: string) =>
    expect
      .poll(async () => {
        const answer = await page.request.post(`${shellPath}/${sessionId}/input`, {
          data: { data: Buffer.from("true\n").toString("base64") },
        });
        return answer.status();
      })
      .toBe(409);

  await page.goto(instancePath);
  let open = opened();
  await tab(page, "Shell").click();
  const first = ((await (await open).json()) as { sessionId: string }).sessionId;

  const shell = page.getByRole("region", { name: "Shell" });
  // The prompt names the user too; the line whoami prints is the user name alone.
  await expect(shell).toContainText("$");
  await shell.click();
  await page.keyboard.type("whoami");
  await page.keyboard.press("Enter");
  await expect(shell.getByText(`zill_${instanceId}`, { exact: true }).first()).toBeVisible();

  let end = ended(first);
  await tab(page, "Logs").click();
  expect((await end).status()).toBe(204);
  await refusesInput(first);

  open = opened();
  await tab(page, "Shell").click();
  const second = ((await (await open).json()) as { sessionId: string }).sessionId;
  await expect(shell).toContainText("$");
  end = ended(second);
  // The breadcrumb's link to the project.
  await page.getByRole("link", { name: project, exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: project, exact: true })).toBeVisible();
  expect((await end).status()).toBe(204);
  await refusesInput(second);
});

test("the tabs a member may not use are not shown: Mail on production, Shell for developers there", async ({
  page,
  browser,
}) => {
  const all = ["Overview", "Builds", "Logs", "Mail", "Shell", "Metrics", "Backups", "Settings"];
  await page.goto(instancePath);
  await expect.poll(() => tabNames(page)).toEqual(all);
  // T-039's charts are a tab of their own.
  await tab(page, "Metrics").click();
  await expect(page.getByRole("heading", { name: "Metrics" })).toBeVisible();
  await expect(page.getByRole("group", { name: "Time range" })).toBeVisible();

  const developer = await newDeveloper(page, browser, teamId, {
    name: "Devon Developer",
    email: "devon@example.com",
  });
  const devPage = await developer.newPage();
  const setStage = async (stage: string) => {
    const answer = await page.request.patch(`/api/teams/${teamId}/projects/${projectId}/branches/main`, {
      data: { stage },
    });
    expect(answer.status()).toBe(200);
  };

  await devPage.goto(instancePath);
  await expect.poll(() => tabNames(devPage)).toEqual(all);

  await setStage("production");
  try {
    await page.reload();
    await stageShown(page, "Production");
    await expect.poll(() => tabNames(page)).toEqual(all.filter((name) => name !== "Mail"));
    await devPage.reload();
    await stageShown(devPage, "Production");
    await expect
      .poll(() => tabNames(devPage))
      .toEqual(all.filter((name) => name !== "Mail" && name !== "Shell"));
    // The hidden tabs' own URLs say why instead of opening anything.
    await devPage.goto(`${instancePath}/shell`);
    await expect(devPage.getByText("Developers cannot open a shell on production.")).toBeVisible();
    await expect(devPage.getByRole("region", { name: "Shell" })).toHaveCount(0);
    await devPage.goto(`${instancePath}/mail`);
    await expect(devPage.getByText("Production sends its mail for real, so none is caught here.")).toBeVisible();
    // The API agrees: the developer may not open a shell there.
    const refused = await devPage.request.post(`/api/teams/${teamId}/instances/${instanceId}/shell`, {
      data: {},
    });
    expect(refused.status()).toBe(403);
  } finally {
    await setStage("development");
    await developer.close();
  }
});
