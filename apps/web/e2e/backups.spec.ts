import { expect, test, type Page } from "@playwright/test";
import { newMember, odoo } from "./helpers";
import { teamUrl } from "./test-user";

// Runs in the "backups" project, last: e2e/stages.spec.ts has made the fixture's main,
// which e2e/projects.spec.ts deployed, the production instance this spec backs up and
// restores, and no other playbook runs on the test server meanwhile.

const project = "sample-addons";
const instanceHost = `main-${project}.zill.test`;
const s3 = {
  endpoint: process.env.ZILL_DEV_S3_ENDPOINT!, // http://s3:7070: the e2e service reaches it
  region: process.env.ZILL_DEV_S3_REGION!,
  bucket: process.env.ZILL_DEV_S3_BUCKET!,
  accessKey: process.env.ZILL_DEV_S3_ACCESS_KEY!,
  secretKey: process.env.ZILL_DEV_S3_SECRET_KEY!,
};

test.describe.configure({ mode: "serial" });

let instancePath = "";

/** Opens main's instance page on its Backups tab, a link in the record's tabs. */
async function openBackups(page: Page) {
  await page.goto(instancePath);
  const backups = page.getByRole("navigation", { name: "Sections" }).getByRole("link", { name: "Backups" });
  await backups.click();
  await expect(backups).toHaveAttribute("aria-current", "page");
}

const manualBackup = (page: Page) => page.getByRole("row").filter({ hasText: "Manual" }).first();

/** Picks `item` in the row's "⋯" menu. */
async function rowAction(page: Page, item: string) {
  await manualBackup(page).getByRole("button", { name: /^Actions for / }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

test("an owner backs up production, changes it, restores it and sees the earlier data; download fetches both files", async ({
  page,
}) => {
  test.setTimeout(25 * 60_000);
  const partner = `Made after the backup ${Date.now()}`;

  await test.step("connect T-029's storage", async () => {
    await page.goto("/");
    await expect(page).toHaveURL(teamUrl);
    await page.getByRole("link", { name: "Settings" }).click();
    await page.getByRole("link", { name: "Backup storage" }).click();
    for (const [label, value] of [
      ["Endpoint", s3.endpoint],
      ["Region", s3.region],
      ["Bucket", s3.bucket],
      ["Access key", s3.accessKey],
    ]) {
      await page.getByRole("textbox", { name: label }).fill(value);
    }
    await page.getByLabel("Secret key", { exact: true }).filter({ visible: true }).fill(s3.secretKey);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText(/wrote a test object to the bucket/).filter({ visible: true })).toBeVisible();
  });

  await test.step("open the production instance's backups", async () => {
    await page.getByRole("link", { name: "Projects" }).click();
    // The Overview lists production instances under their project's name: wait for the list.
    await expect(page.getByRole("heading", { level: 1, name: "Projects" })).toBeVisible();
    await page.getByRole("link", { name: project, exact: true }).click();
    await page.getByRole("link", { name: "main", exact: true }).click();
    await expect(page.locator("[data-page-header]").filter({ visible: true })).toContainText("Production");
    instancePath = new URL(page.url()).pathname;
    await openBackups(page);
  });
  const instance = () => odoo(instanceHost, instancePath.split("/").pop()!);

  await test.step("back up now", async () => {
    expect(instance().count("res.partner", [["name", "=", partner]])).toBe(0);
    // The record's actions are in its header; "Back up now" is in the "⋯".
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Back up now" }).click();
    // Runs on a server go one at a time, and e2e/stages.spec.ts ends by starting the
    // deploy of a new instance (4 to 6 minutes) on this one: the backup waits for it.
    await expect(manualBackup(page)).toContainText("Succeeded", { timeout: 10 * 60_000 });
  });

  await test.step("change the data, restore the backup, and see the earlier data again", async () => {
    expect(instance().create("res.partner", { name: partner })).toBeGreaterThan(0);
    expect(instance().count("res.partner", [["name", "=", partner]])).toBe(1);

    await rowAction(page, "Restore…");
    const dialog = page.getByRole("alertdialog");
    await dialog.getByRole("textbox", { name: /to confirm/ }).fill(instanceHost);
    await dialog.getByRole("button", { name: "Restore" }).click();

    // While it restores, the instance answers nothing, or not yet with the old data.
    const count = () => {
      try {
        return instance().count("res.partner", [["name", "=", partner]]);
      } catch {
        return -1;
      }
    };
    await expect.poll(count, { timeout: 3 * 60_000, intervals: [2_000] }).toBe(0);
    await expect(page.getByText("Running", { exact: true }).filter({ visible: true }).first()).toBeVisible({
      timeout: 60_000,
    });
  });

  await test.step("download offers two links that fetch the files", async () => {
    await openBackups(page);
    await rowAction(page, "Download");
    const links = page.getByRole("alertdialog", { name: /^Download the backup of / });
    await expect(links).toContainText("15 minutes");
    const database = await links.getByRole("link", { name: "Database" }).getAttribute("href");
    const files = await links.getByRole("link", { name: "Files" }).getAttribute("href");

    // Pre-signed for http://s3:7070, which only the services reach: fetched from here.
    const dump = Buffer.from(await (await fetch(database!)).arrayBuffer());
    expect(dump.subarray(0, 5).toString()).toBe("PGDMP"); // pg_dump's custom format
    const tarball = Buffer.from(await (await fetch(files!)).arrayBuffer());
    expect([tarball[0], tarball[1]]).toEqual([0x1f, 0x8b]); // gzip
  });
});

test("a developer sees the backups but no buttons to make, download or restore them", async ({
  page,
  browser,
}) => {
  await page.goto(instancePath);
  const other = await newMember(
    page,
    browser,
    instancePath.split("/")[2],
    { name: "Bea Backup", email: "bea@example.com" },
    "developer",
  );
  const devPage = await other.newPage();
  await openBackups(devPage);

  await expect(manualBackup(devPage)).toContainText("Succeeded");
  await expect(devPage.getByRole("button", { name: /Back up|Download|Restore|^Actions for / })).toHaveCount(0);
  // Nor in the record's "⋯", which keeps only what a developer may do.
  await devPage.getByRole("button", { name: "More actions" }).click();
  await expect(devPage.getByRole("menuitem")).toHaveText(["Copy instance URL"]);
  await other.close();
});
