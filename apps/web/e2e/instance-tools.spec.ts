import { readFileSync } from "node:fs";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  collectSizes,
  createInstance,
  instanceCurl,
  instanceStatus,
  instanceTab,
  longestRemoval,
  odooError,
  onTestServer,
  sharedInstance,
} from "./helpers";

// Runs in the "tools" project, after "integrations" (T-090, T-105): shop's Database tab and log
// viewer, Stop and Start on shop, and a removal with its boxes on a new instance,
// "scratch", while no other playbook runs on the test server. shop answers over
// HTTPS after e2e/domains.spec.ts, over HTTP before: run alone, after "instances".

test.describe.configure({ mode: "serial" });

const shop = () => sharedInstance("shop");
const teamOf = (path: string) => path.split("/")[2];

/** shop as the API has it now. */
async function shopNow(page: Page) {
  const { path, id } = shop();
  const answer = await page.request.get(`/api/teams/${teamOf(path)}/instances/${id}`);
  expect(answer.ok()).toBe(true);
  return (await answer.json()) as { url: string; production: boolean; serverName: string };
}

/**
 * A backup storage for the team, T-029's dev S3, unless it has one already
 * (e2e/backups.spec.ts adds it): the team's first, so its default.
 */
async function ensureStorage(page: Page, teamId: string) {
  const storages = `/api/teams/${teamId}/backup-storages`;
  const listed = await page.request.get(storages);
  expect(listed.ok()).toBe(true);
  if (((await listed.json()) as unknown[]).length > 0) return;
  const answer = await page.request.post(storages, {
    data: {
      name: "Backups",
      kind: "s3",
      s3: {
        endpoint: process.env.ZILL_DEV_S3_ENDPOINT,
        region: process.env.ZILL_DEV_S3_REGION,
        bucket: process.env.ZILL_DEV_S3_BUCKET,
        accessKey: process.env.ZILL_DEV_S3_ACCESS_KEY,
        secretKey: process.env.ZILL_DEV_S3_SECRET_KEY,
      },
    },
  });
  expect(answer.status()).toBe(201);
}

/** The HTTP status the instance at `url` answers `path` with. */
const statusOf = (url: string, path: string) => instanceCurl(url, path, ["-o", "/dev/null", "-w", "%{http_code}"]);

test("the Database tab: the sizes Zillsh read, a chart of each, and how to connect", async ({ page }) => {
  test.setTimeout(5 * 60_000);
  const { path, id } = shop();
  await test.step("read the sizes now, as the daily job does", () => collectSizes(page, path));

  await page.goto(path);
  await instanceTab(page, "Database").click();
  await expect(page).toHaveURL(`${path}/database`);
  await expect(instanceTab(page, "Database")).toHaveAttribute("aria-current", "page");
  const size = page.getByRole("region", { name: "Size", exact: true });
  await expect(size).toContainText(/Database[\d.]+ (B|KB|MB|GB)/);
  await expect(size).toContainText(/Filestore[\d.]+ (B|KB|MB|GB)/);
  await expect(size).toContainText(/Read on \w{3} \d+, \d{4}\./);
  await expect(page.getByRole("figure", { name: "Database" })).toBeVisible();
  await expect(page.getByRole("figure", { name: "Filestore" })).toBeVisible();
  await size.getByRole("button", { name: "Show as a table" }).click();
  // Its header, then a row for each day read, today's first.
  await expect(size.getByRole("table").getByRole("row").nth(1)).toContainText(/[\d.]+ (B|KB|MB|GB)/);

  const connection = page.getByRole("region", { name: "Connection" });
  await expect(connection).toContainText(`Databasezill_${id}`);
  await expect(connection).toContainText("Hostlocal socket");
  await expect(connection).toContainText("Port5432");
  await expect(connection.getByRole("textbox", { name: "Connect over SSH" })).toHaveValue(new RegExp(`psql.*zill_${id}`));
});

test("the Logs tab: errors to jump between, the level filter, search, Load older, wrap and download", async ({ page }) => {
  test.setTimeout(5 * 60_000);
  const { path, id, adminPassword } = shop();
  const { url } = await shopNow(page);
  const stamp = Date.now();
  const marker = `zill-e2e-${stamp}`;

  await test.step("an old line, 250 newer requests, then two errors with their tracebacks", async () => {
    instanceCurl(url, `/web/health?${marker}-old`);
    instanceCurl(url, `/web/health?${marker}-[1-250]`);
    odooError(url, id, adminPassword, `zill_e2e_first_${stamp}`);
    odooError(url, id, adminPassword, `zill_e2e_second_${stamp}`);
  });

  await page.goto(path);
  await instanceTab(page, "Logs").click();
  await expect(page).toHaveURL(`${path}/logs`);
  const log = page.getByRole("log", { name: "Odoo log" });
  await expect(log).toContainText(`zill_e2e_second_${stamp}`);
  await expect(page.getByText("Following new lines")).toBeVisible();
  const errors = page.getByRole("group", { name: "Errors" });
  const counter = errors.getByRole("status");

  await test.step("N jumps to the newest error, highlighted, and pauses; N and n go between errors; Resume", async () => {
    await expect(counter).toHaveText(/^\d+ errors?$/);
    const count = Number((await counter.textContent())!.split(" ")[0]);
    expect(count).toBeGreaterThanOrEqual(2);
    await page.keyboard.press("Shift+N");
    const current = log.locator("[data-current]");
    await expect(current).toHaveAttribute("data-level", "error");
    await expect(current).toContainText("Exception during request handling.");
    await expect(current).toHaveAttribute("aria-current", "true");
    await expect(counter).toHaveText(`Error ${count} of ${count}`);
    // Its traceback follows it, with the method it called.
    await expect(
      current.locator(`xpath=following-sibling::*[contains(., "zill_e2e_second_${stamp}")]`).first(),
    ).toBeVisible();
    await expect(page.getByText("Paused", { exact: true })).toBeVisible();

    await page.keyboard.press("Shift+N");
    await expect(counter).toHaveText(`Error ${count - 1} of ${count}`);
    await expect(
      current.locator(`xpath=following-sibling::*[contains(., "zill_e2e_first_${stamp}")]`).first(),
    ).toBeVisible();
    await page.keyboard.press("n");
    await expect(counter).toHaveText(`Error ${count} of ${count}`);
    await errors.getByRole("button", { name: "Previous error" }).click();
    await expect(counter).toHaveText(`Error ${count - 1} of ${count}`);

    await page.getByRole("button", { name: "Resume" }).click();
    await expect(page.getByText("Following new lines")).toBeVisible();
    await expect(log.locator("[data-current]")).toHaveCount(0);
  });

  await test.step("Errors only shows the errors and their tracebacks; All levels everything again", async () => {
    const level = page.getByRole("combobox", { name: "Level" });
    await level.selectOption({ label: "Errors only" });
    await expect(log.locator('[data-line]:not([data-level="error"])')).toHaveCount(0);
    await expect(log).toContainText(`zill_e2e_second_${stamp}`);
    await level.selectOption({ label: "All levels" });
    await expect(log.locator('[data-level="info"]').first()).toBeVisible();
  });

  await test.step("the search runs on the server; its clear button ends it", async () => {
    const search = page.getByRole("searchbox", { name: "Search the log" });
    await search.fill(`${marker}-old`);
    // Odoo logs the request and a warning about its ignored argument: only those show.
    const lines = log.locator("[data-line]");
    await expect(lines.filter({ hasText: `${marker}-old` }).first()).toBeVisible();
    await expect(lines.filter({ hasNotText: `${marker}-old` })).toHaveCount(0);
    await page.getByRole("button", { name: "Clear search" }).click();
    await expect(search).toHaveValue("");
    await expect(log).toContainText(`zill_e2e_second_${stamp}`);
  });

  await test.step("Load older brings the lines before the newest 200", async () => {
    await expect(log).not.toContainText(`${marker}-old`);
    await log.getByRole("button", { name: "Load older" }).click();
    await expect(log).toContainText(`${marker}-old`);
    await expect(page.getByText("Paused", { exact: true })).toBeVisible();
  });

  await test.step("wrapping, on by default, stays off after a reload until turned on", async () => {
    const wrap = page.getByRole("button", { name: "Wrap lines" });
    await expect(wrap).toHaveAttribute("aria-pressed", "true");
    await expect(log).toHaveAttribute("data-wrap", "");
    await wrap.click();
    await expect(log).not.toHaveAttribute("data-wrap");
    await page.reload();
    await expect(page.getByRole("button", { name: "Wrap lines" })).toHaveAttribute("aria-pressed", "false");
    await expect(log).not.toHaveAttribute("data-wrap");
    await page.getByRole("button", { name: "Wrap lines" }).click();
    await expect(log).toHaveAttribute("data-wrap", "");
  });

  await test.step("Download saves the last hour as a file", async () => {
    await page.getByRole("button", { name: "Download", exact: true }).click();
    const downloading = page.waitForEvent("download");
    await page.getByRole("menuitem", { name: "Last hour" }).click();
    const download = await downloading;
    expect(download.suggestedFilename()).toBe("shop-1h.log");
    const text = readFileSync((await download.path())!, "utf8");
    expect(text).toContain(`${marker}-old`);
    expect(text).toContain(`zill_e2e_second_${stamp}`);
  });
});

test("Stop asks first: shop is Stopped, with a band, what is refused says why, its site answers 503; Start brings it back", async ({
  page,
}) => {
  test.setTimeout(10 * 60_000);
  const { path, id } = shop();
  const { url } = await shopNow(page);
  await page.goto(path);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Stop…" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Stop shop?" });
  await expect(dialog).toContainText("Its database and files stay as they are.");
  await dialog.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.getByText("A stop of shop is queued.").filter({ visible: true })).toBeVisible();
  await instanceStatus(page, "Stopped", 5);

  const band = page.getByRole("region", { name: "shop is stopped" });
  await expect(band).toBeVisible();
  const updateNow = page.locator("[data-page-actions]").getByRole("button", { name: "Update now" });
  await expect(updateNow).toBeDisabled();
  await expect(updateNow).toHaveAccessibleDescription("Start the instance first");
  await page.getByRole("button", { name: "More actions" }).click();
  const restart = page.getByRole("menuitem", { name: "Restart" });
  await expect(restart).toHaveAttribute("data-disabled", "");
  await expect(restart).toContainText("Start the instance first");
  await expect(page.getByRole("menuitem", { name: "Start", exact: true })).toBeVisible();
  await page.getByRole("menu").press("Escape");
  expect(statusOf(url, "/web/login")).toBe("503");
  await instanceTab(page, "Shell").click();
  await expect(page.getByText("Start the instance first to open a shell.").filter({ visible: true })).toBeVisible();

  await band.getByRole("button", { name: "Start", exact: true }).click();
  await instanceStatus(page, "Running", 5);
  await expect(band).toHaveCount(0);
  await expect.poll(() => statusOf(url, "/web/login"), { timeout: 2 * 60_000, intervals: [2_000] }).toBe("200");
});

/**
 * What sticks out of `dialog`: any element shown past its left or right edge, or
 * the dialog past the window's, and any button or the dialog whose content is
 * wider than itself. Visually hidden inputs (1px) are left out.
 */
function overflowing(dialog: Locator) {
  return dialog.evaluate((element) => {
    const box = element.getBoundingClientRect();
    const describe = (child: Element) =>
      `<${child.tagName.toLowerCase()}> ${(child.getAttribute("aria-label") ?? child.textContent ?? "").trim().slice(0, 60)}`;
    const outside = [element, ...element.querySelectorAll("*")].filter((child) => {
      const { left, right, width, height } = child.getBoundingClientRect();
      if (width <= 1 || height <= 1) return false;
      return child === element ? left < 0 || right > window.innerWidth : left < box.left - 0.5 || right > box.right + 0.5;
    });
    const spilling = [element, ...element.querySelectorAll("button")].filter(
      (child) => child.scrollWidth > child.clientWidth + 1,
    );
    return [...outside.map((child) => `past the edge: ${describe(child)}`), ...spilling.map((child) => `wider inside: ${describe(child)}`)];
  });
}

test("the removal dialog keeps its longest label inside it, 512px wide at 1440 and 320px at 390", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(shop().path);
  await page.getByRole("button", { name: "More actions" }).click();
  await page.getByRole("menuitem", { name: "Remove instance…" }).click();
  const dialog = page.getByRole("alertdialog", { name: "Remove shop?" });
  const confirm = await longestRemoval(dialog, "shop");
  for (const [width, dialogWidth] of [
    [1440, 512],
    [390, 320],
  ]) {
    await page.setViewportSize({ width, height: 900 });
    await expect.poll(async () => (await dialog.boundingBox())?.width, { message: `at ${width}px` }).toBeCloseTo(dialogWidth, 0);
    expect(await overflowing(dialog), `at ${width}px, nothing sticks out of the dialog`).toEqual([]);
    // The label wraps: its button is taller than one 36px line.
    expect((await confirm.boundingBox())!.height, `at ${width}px`).toBeGreaterThan(36);
  }
  // Nothing is removed: the later projects use shop.
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
});

test("a removal with its boxes: shop's defaults, then scratch backed up and removed, its database and filestore kept where the toast and Activity say", async ({
  page,
}) => {
  test.setTimeout(30 * 60_000);
  const { path, id } = shop();
  const team = teamOf(path);
  const now = await shopNow(page);
  await ensureStorage(page, team);

  await test.step("shop: a final backup first by default on production only; it and deleting the backups exclude each other", async () => {
    await page.goto(path);
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Remove instance…" }).click();
    const dialog = page.getByRole("alertdialog", { name: "Remove shop?" });
    const finalBackup = dialog.getByRole("checkbox", { name: "Take a final backup first" });
    const deleteBackups = dialog.getByRole("checkbox", { name: "Delete its backups" });
    await expect(finalBackup).toHaveAttribute("aria-checked", String(now.production));
    if (now.production) {
      await expect(deleteBackups).toHaveAttribute("data-disabled", "");
      await expect(dialog).toContainText("Not with a final backup.");
      await finalBackup.click();
    }
    await deleteBackups.click();
    await expect(finalBackup).toHaveAttribute("data-disabled", "");
    await expect(dialog).toContainText("Not while its backups are deleted.");
    await expect(dialog.getByRole("button", { name: "Remove shop and its backups", exact: true })).toBeVisible();
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toHaveCount(0);
  });

  const scratch = await test.step("create scratch", async () => {
    const created = await createInstance(page, { name: "scratch", server: now.serverName });
    await instanceStatus(page, "Running", 20);
    return created;
  });

  await test.step("remove it with a final backup, keeping its database and filestore", async () => {
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Remove instance…" }).click();
    const dialog = page.getByRole("alertdialog", { name: "Remove scratch?" });
    await expect(dialog.getByRole("checkbox", { name: "Take a final backup first" })).toHaveAttribute("aria-checked", "false");
    await dialog.getByRole("checkbox", { name: "Keep the database" }).click();
    await dialog.getByRole("checkbox", { name: "Keep the filestore" }).click();
    await dialog.getByRole("checkbox", { name: "Take a final backup first" }).click();
    await dialog
      .getByRole("button", { name: "Back up and remove scratch, keep its database and filestore", exact: true })
      .click();
    await expect(page).toHaveURL(/\/instances$/);
  });

  const kept = new RegExp(
    `scratch removed; database kept as zill_${scratch.id}_removed_\\d{8}, owned by postgres; filestore kept in /opt/zill/removed/${scratch.id}-\\d{8}/filestore`,
  );
  await test.step("its end's toast and Activity say where the database and filestore went", async () => {
    const toast = page.getByRole("region", { name: "Updates" }).getByRole("listitem");
    await expect(toast.filter({ hasText: kept })).toBeVisible({ timeout: 10 * 60_000 });
    const row = page.getByRole("row").filter({ has: page.getByRole("link", { name: "scratch", exact: true }) });
    await expect(row).toHaveCount(0, { timeout: 60_000 });
    await page.goto(`/teams/${team}/activity`);
    await expect(page.getByText(kept).filter({ visible: true }).first()).toBeVisible();
    await expect(
      page.getByText("Final backup of scratch queued, before its removal").filter({ visible: true }).first(),
    ).toBeVisible();
  });

  await test.step("on the server, the database renamed and the filestore moved aside", async () => {
    const found = onTestServer(
      `cd /tmp && sudo -u postgres psql -Atc "SELECT datname FROM pg_database WHERE datname LIKE 'zill_${scratch.id}_removed_%'" && sudo sh -c 'ls -d /opt/zill/removed/${scratch.id}-*/filestore'`,
    );
    expect(found).toMatch(new RegExp(`^zill_${scratch.id}_removed_\\d{8}$`, "m"));
    expect(found).toMatch(new RegExp(`^/opt/zill/removed/${scratch.id}-\\d{8}/filestore$`, "m"));
  });
});
