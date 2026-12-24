import { lookup } from "node:dns/promises";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  backUpNow,
  collectSizes,
  createInstance,
  instanceCurl,
  instanceStatus,
  instanceTab,
  jsonRpc,
  newInstanceHydrated,
  newTeam,
  sessionOf,
} from "./helpers";
import { teamPathOf } from "./test-user";

// Runs in the "cluster" project, after "cloud" and before "layout" (T-134, T-138, T-142): Odoo in the
// cluster Zillsh runs in (decision 0017), on the `cluster` service, never the test server. In a
// team of its own, "Orchard", it adds the cluster, follows its check to Ready, creates an
// instance there, opens it over HTTPS through the cluster's Ingress, reads and searches its log,
// types in its shell, sees its metrics, reads a caught message, logs in to its Odoo, adds domains whose
// certificates come, are refused and stay pending, backs it up, restores it, starts a second
// instance from that backup, stops, starts and removes them, then removes the cluster, so it can
// run again and another team could have the cluster. Only two instances are created, as each
// takes about 5 minutes.
// Skipped without the service: dc up -d --wait cluster; it needs s3 too. With
// ZILL_E2E_SCREENSHOTS set, it photographs what it passes, at 1440 and 390.

const screenshots = process.env.ZILL_E2E_SCREENSHOTS;
const cluster = "k8s";
const name = "orchard";
const second = "orchard-restored";
const urlOf = (instance: string) => `https://${instance}.zill.test`;

/** The status the cluster's Ingress answers `path` with at `url`; "000" when nothing answers. */
function statusOf(path: string, url = urlOf(name)) {
  try {
    return instanceCurl(url, path, ["--max-time", "20", "-o", "/dev/null", "-w", "%{http_code}"], "cluster");
  } catch {
    return "000";
  }
}

/** Calls Odoo on an instance in the cluster as admin; `database` changes with every restore, so the API says it. */
async function odooIn(page: Page, path: string, password: string) {
  const { database, url } = (await (await page.request.get(`/api${path}`)).json()) as { database: string; url: string };
  // Each of its two Nginx pods notices a new Odoo within a few seconds, and answers 502 until then:
  // log in until both have, as the Ingress takes them in turn.
  let uid: ReturnType<typeof jsonRpc>["result"];
  await expect(() => {
    for (let time = 0; time < 6; time++) {
      uid = jsonRpc(url, "common", "login", [database, "admin", password], "cluster").result;
      expect(typeof uid, "logged in as admin").toBe("number");
    }
  }).toPass({ timeout: 60_000 });
  return (model: string, method: string, args: Parameters<typeof jsonRpc>[3]) =>
    jsonRpc(url, "object", "execute_kw", [database, uid!, password, model, method, args], "cluster").result;
}

/** A domain's row on the Domains tab. */
const domainRow = (page: Page, domain: string) =>
  page.getByRole("row").filter({ has: page.getByRole("link", { name: domain, exact: true }) });

/** Adds a domain through its dialog, and waits until its run has ended. */
async function addDomain(page: Page, domain: string) {
  await page.getByRole("button", { name: "Add domain" }).click();
  const dialog = page.getByRole("dialog", { name: `Add a domain to ${name}` });
  await expect(dialog).toContainText("so cert-manager can get its certificate");
  await dialog.getByRole("textbox", { name: "Domain" }).fill(domain);
  await dialog.getByRole("button", { name: "Add domain" }).click();
  await expect(dialog).toBeHidden();
  await expect(domainRow(page, domain)).toBeVisible();
  // Until its run ends, it has no certificate, nor a reason why.
  await expect(domainRow(page, domain).locator("[data-status]").first()).not.toHaveText("None", { timeout: 3 * 60_000 });
  await expect(page.getByRole("button", { name: "Add domain" })).toBeEnabled({ timeout: 60_000 });
}

/** Photographs the page in light and dark at both widths, with `part` in the middle, into test-results/<ZILL_E2E_SCREENSHOTS>/. */
async function shoot(page: Page, shot: string, part?: Locator) {
  if (!screenshots) return;
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expect(page.locator("html")).toHaveClass(new RegExp(`\\b${scheme}\\b`));
      await page.mouse.move(width - 1, 899); // no hover on what the shot shows
      await page.waitForTimeout(250); // colors change with a 150ms transition
      await part?.evaluate((element) => element.scrollIntoView({ block: "center" }));
      await page.screenshot({ path: `test-results/${screenshots}/${shot}-${width}-${scheme}.png`, animations: "disabled" });
    }
  }
  await page.emulateMedia({ colorScheme: "light" });
  await page.setViewportSize({ width: 1280, height: 720 });
}

/** The page shows nothing of what a cluster lacks: an address, a port, a key, SSH. A page kept hidden doesn't count. */
async function nothingMissing(page: Page, part = page.getByRole("main").filter({ visible: true })) {
  await expect(part).not.toContainText(/null|undefined|SSH|public key|Bootstrap/, { useInnerText: true });
}

test("the cluster is added, and an instance in it created, given domains, backed up, restored, copied into a new one, stopped, started and removed", async ({ page }) => {
  const running = await lookup("cluster").then(
    () => true,
    () => false,
  );
  test.skip(!running, "The cluster service isn't running: dc up -d --wait cluster");
  test.setTimeout(60 * 60_000); // each of its two instances takes about 5 minutes to create
  await newTeam(page, "Orchard");
  const team = teamPathOf(page.url());
  expect((await page.request.patch(`/api${team}`, { data: { baseDomain: "zill.test" } })).status()).toBe(200);
  const header = page.locator("[data-page-header]").filter({ visible: true });

  await test.step("Add server offers This cluster, marked Preview, with a name alone", async () => {
    await page.goto(`${team}/servers/new`);
    const choice = page.getByRole("radiogroup", { name: "Where" }).getByRole("radio", { name: /^This cluster/ });
    // A click before the page hydrates chooses nothing: choose until it shows.
    await expect(async () => {
      await choice.click();
      await expect(choice).toBeChecked({ timeout: 1_000 });
    }).toPass({ timeout: 30_000 });
    await expect(page.getByRole("textbox", { name: "Host" })).toHaveCount(0);
    await page.getByRole("textbox", { name: "Name", exact: true }).fill(cluster);
    await shoot(page, "add-server");
    await page.getByRole("button", { name: "Add cluster" }).click();
  });

  await test.step("its page: the check ends Ready, with the cluster's versions, and nothing of SSH", async () => {
    await expect(page.getByRole("heading", { level: 1, name: cluster, exact: true })).toBeVisible();
    await expect(header).toContainText("Preview");
    await expect(header.getByText("Ready", { exact: true })).toBeVisible({ timeout: 3 * 60_000 });
    for (const fact of ["Kubernetes", "CloudNativePG", "PostgreSQL"]) {
      await expect(page.locator("dt", { hasText: new RegExp(`^${fact}$`) }).locator("+ dd")).toHaveText(/\d/);
    }
    await expect(page.locator("dt", { hasText: /^File locks$/ }).locator("+ dd")).toHaveText(/^Work between pods/);
    await expect(header.getByRole("button", { name: "Check again" })).toBeEnabled();
    await expect(page.getByRole("region", { name: "Connection" })).toHaveCount(0);
    await nothingMissing(page);
    await page.reload(); // its runs list, with the check that ended
    await expect(page.getByRole("region", { name: "Runs" }).getByRole("row").filter({ hasText: "cluster_check" })).toContainText("Succeeded");
    await shoot(page, "cluster");
    await page.goto(`${team}/servers`);
    const row = page.getByRole("row").filter({ hasText: cluster });
    await expect(row).toContainText("The cluster Zillsh runs in");
    await nothingMissing(page, row);
    await shoot(page, "servers");
  });

  await test.step("New instance on it asks for the volume's size", async () => {
    await page.goto(`${team}/instances/new`);
    await newInstanceHydrated(page);
    await expect(page.getByRole("combobox", { name: "Server" })).toContainText(cluster);
    await expect(page.getByRole("spinbutton", { name: "Volume size, in GB" })).toHaveValue("10");
    await page.getByRole("textbox", { name: "Name", exact: true }).fill(name);
    await shoot(page, "new-instance", page.getByRole("spinbutton", { name: "Volume size, in GB" }));
    await page.goto(team);
  });

  const instance = await createInstance(page, { name, server: cluster });
  await test.step("it gets to Running, with the tabs it supports, and its site answers through the Ingress over HTTPS", async () => {
    await page.goto(instance.path);
    await instanceStatus(page, "Running", 15);
    await expect(page.getByRole("navigation", { name: "Sections" }).getByRole("link")).toHaveText([
      "Overview",
      "Repositories",
      "History",
      "Logs",
      "Mail",
      "Shell",
      "Metrics",
      "Backups",
      "Domains",
      "Database",
      "Settings",
    ]);
    // Its certificate usually comes with its first run; a late one, within about a minute after.
    await expect(header.getByRole("link", { name: "Open Odoo" })).toHaveAttribute("href", urlOf(name), { timeout: 3 * 60_000 });
    await expect(page.getByRole("region", { name: "Instance", exact: true })).toContainText("Volume10 GB");
    await nothingMissing(page);
    await expect.poll(() => statusOf("/web/login"), { timeout: 2 * 60_000, intervals: [2_000] }).toBe("200");
    // Its Nginx learns of the certificate a few seconds after Zillsh does.
    await expect.poll(() => statusOf("/web/login", `http://${name}.zill.test`), { timeout: 60_000, intervals: [2_000] }).toBe("301");
    await shoot(page, "instance");
  });

  await test.step("Logs: its pod's lines, new ones as they come, and a search that is plain text", async () => {
    await instanceTab(page, "Logs").click();
    await expect(page.getByText(/^From the pods running now: .* The search takes plain text\.$/).filter({ visible: true })).toBeVisible();
    const log = page.getByRole("log", { name: "Odoo log" });
    await expect(log).toContainText("HTTP service (werkzeug) running on");
    const marker = `zill-e2e-${Date.now()}`;
    expect(statusOf(`/web/login?${marker}`)).toBe("200");
    await expect(log).toContainText(marker);
    await shoot(page, "instance-logs");
    // As a regular expression this would match every request's line too.
    await page.getByRole("searchbox", { name: "Search the log" }).fill("(werkzeug)");
    await expect(log).not.toContainText(marker);
    await expect(log).toContainText("HTTP service (werkzeug) running on");
    const lines = await log.locator("[data-line]").allTextContents();
    expect(lines.filter((line) => !line.includes("(werkzeug)"))).toEqual([]);
  });

  await test.step("Shell: a command runs as Odoo's own user", async () => {
    await instanceTab(page, "Shell").click();
    const shell = page.getByRole("region", { name: "Shell" });
    await expect(shell).toContainText("$");
    await shell.click();
    await page.keyboard.type('echo "I am $(id -un)"');
    await page.keyboard.press("Enter");
    await expect(shell).toContainText("I am odoo");
    await shoot(page, "instance-shell");
  });

  await test.step("Metrics: memory and CPU in cores; the Overview has RAM, and no share of CPU; the Database tab has the sizes", async () => {
    await instanceTab(page, "Metrics").click();
    // A reading a minute, from a metrics-server that takes its own time to see a new pod.
    await expect(page.getByRole("figure", { name: "Memory" })).toContainText(/Now \d+ MB/, { timeout: 4 * 60_000 });
    await expect(page.getByRole("figure", { name: "CPU" })).toContainText(/Now \d+(\.\d+)? cores/, { timeout: 4 * 60_000 });
    await shoot(page, "instance-metrics");
    await page.goto(instance.path);
    await expect(page.getByRole("meter", { name: "RAM" })).toHaveAttribute("aria-valuetext", / of /);
    await expect(page.getByRole("meter", { name: "CPU" })).toHaveCount(0);
    await shoot(page, "instance-resources", page.getByRole("meter", { name: "RAM" }));
    await collectSizes(page, instance.path);
    await instanceTab(page, "Database").click();
    const size = page.getByRole("region", { name: "Size", exact: true });
    await expect(size).toContainText(/Database[\d.]+ MB/);
    await expect(size).toContainText(/Filestore[\d.]+ (B|KB|MB)/);
    await expect(page.getByRole("textbox", { name: "Connect with kubectl" })).toHaveValue(/^kubectl /);
    await shoot(page, "instance-database");
  });

  await test.step("Mail: a message Odoo sends is caught, listed and read", async () => {
    const odoo = await odooIn(page, instance.path, instance.adminPassword);
    const subject = `Caught ${Date.now()}`;
    const model = odoo("ir.model", "search", [[["model", "=", "res.partner"]]]) as number[];
    const code = [
      "server = env['ir.mail_server']",
      `message = server.build_email('odoo@example.test', ['someone@example.test'], '${subject}', '<p>Hello from <b>orchard</b></p>', subtype='html')`,
      "server.send_email(message)",
    ].join("\n");
    const action = odoo("ir.actions.server", "create", [{ name: subject, model_id: model[0], state: "code", code }]);
    odoo("ir.actions.server", "run", [[action as number]]);
    await instanceTab(page, "Mail").click();
    const message = page.getByRole("row").filter({ hasText: "someone@example.test" }).getByRole("button", { name: subject });
    await expect(async () => {
      await page.getByRole("button", { name: "Refresh" }).click();
      await expect(message).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 60_000 });
    await shoot(page, "instance-mail");
    await message.click();
    await expect(page.getByRole("heading", { level: 3, name: subject })).toBeVisible();
    const frame = page.locator("iframe[title^='Message:']");
    await expect(frame).toHaveAttribute("sandbox", "");
    await expect(frame.contentFrame().getByText("Hello from orchard")).toBeVisible();
    await shoot(page, "instance-mail-message", frame);
  });

  await test.step("Log in as…: a new tab lands in its Odoo, logged in as the user picked", async () => {
    await header.getByRole("button", { name: "Log in as…" }).click();
    const dialog = page.getByRole("dialog", { name: `Log in to ${name} as…` });
    await expect(dialog.getByRole("option").first()).toContainText("admin");
    await shoot(page, "instance-login-as");
    const opened = page.waitForEvent("popup");
    await dialog.getByRole("button", { name: "Log in", exact: true }).click();
    const odoo = await opened;
    await expect(dialog).toBeHidden();
    await odoo.waitForURL(/^https:\/\/orchard\.zill\.test\/web(?:[/?#]|$)/, { timeout: 60_000 });
    expect(await sessionOf(odoo)).toEqual({ uid: 2, username: "admin" });
    await odoo.close();
  });

  await test.step("Domains: cert-manager gets one its certificate; a refused one says why, and one not in DNS waits", async () => {
    await instanceTab(page, "Domains").click();
    await expect(page.getByText(/cert-manager, which renews them/).filter({ visible: true })).toBeVisible();
    const www = `www.${name}.zill.test`;
    const refused = "refused.zill.test"; // the cluster's own authority refuses it (acme.yaml)
    const nowhere = `${name}.nowhere.zill.test`; // never in DNS
    await addDomain(page, www);
    await expect(domainRow(page, www)).toContainText(/Expires \w{3} \d{1,2}, \d{4}/, { timeout: 2 * 60_000 });
    await expect.poll(() => statusOf("/web/login", `https://${www}`), { timeout: 30_000, intervals: [2_000] }).toBe("200");
    // cert-manager renews by itself: there is nothing to renew by hand.
    await domainRow(page, www).getByRole("button", { name: `Actions for ${www}` }).click();
    await expect(page.getByRole("menuitem", { name: "Check DNS" })).toBeVisible();
    await expect(page.getByRole("menuitem", { name: /certificate/ })).toHaveCount(0);
    await page.keyboard.press("Escape");

    await addDomain(page, refused);
    await expect(domainRow(page, refused)).toContainText("Failed");
    await addDomain(page, nowhere);
    await expect(domainRow(page, nowhere)).toContainText("Waiting");
    // A bad one takes nothing from the others.
    await expect(domainRow(page, www)).toContainText("Expires");
    await expect(page.getByRole("region", { name: "The last domains run failed" })).toHaveCount(0);
    await nothingMissing(page);
    await shoot(page, "domains");

    await domainRow(page, nowhere).getByRole("button", { name: `Certificate error of ${nowhere}` }).click();
    const why = page.getByRole("dialog", { name: `Certificate error of ${nowhere}` });
    await expect(why).toContainText("The certificate comes by itself once the domain's DNS is right");
    await expect(why).toContainText(nowhere);
    // The whole error, wrapped: it never widens the page, on a phone either.
    await page.setViewportSize({ width: 390, height: 900 });
    // Retried: the popover follows the new width a few milliseconds later.
    await expect(async () => {
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(390);
      const box = (await why.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(390);
    }).toPass({ timeout: 5_000 });
    await shoot(page, "domains-error");
    await page.keyboard.press("Escape");
    await page.setViewportSize({ width: 1280, height: 720 });
  });

  const partner = `Made after the backup ${Date.now()}`;
  const partners = [["name", "=", partner]];
  await test.step("backed up to the team's storage", async () => {
    // e2e/backups.spec.ts adds one through the page.
    const storage = await page.request.post(`/api${team}/backup-storages`, {
      data: {
        name: "Backups",
        kind: "s3",
        s3: {
          endpoint: process.env.ZILL_DEV_S3_ENDPOINT,
          region: process.env.ZILL_DEV_S3_REGION,
          bucket: process.env.ZILL_DEV_S3_BUCKET,
          prefix: "orchard",
          accessKey: process.env.ZILL_DEV_S3_ACCESS_KEY,
          secretKey: process.env.ZILL_DEV_S3_SECRET_KEY,
        },
      },
    });
    expect(storage.status(), await storage.text()).toBe(201);
    await page.goto(`${instance.path}/backups`);
    await expect(page.getByText("No backups yet.").filter({ visible: true })).toBeVisible();
    await backUpNow(page);
    const row = page.getByRole("row").filter({ hasText: "Manual" });
    await expect(row).toContainText("Succeeded", { timeout: 5 * 60_000 });
    await expect(row).toContainText("With filestore");
    await nothingMissing(page);
    await shoot(page, "backups");
  });

  await test.step("restored: it says the data will be neutralized, and the earlier data is back", async () => {
    const before = await odooIn(page, instance.path, instance.adminPassword);
    expect(before("res.partner", "create", [{ name: partner }])).toBeGreaterThan(0);
    expect(before("res.partner", "search_count", [partners])).toBe(1);

    await page.getByRole("row").filter({ hasText: "Manual" }).getByRole("button", { name: /^Actions for / }).click();
    await page.getByRole("menuitem", { name: "Restore…" }).click();
    const dialog = page.getByRole("alertdialog", { name: /^Restore the backup of / });
    await expect(dialog).toContainText("Odoo neutralizes the restored data");
    await dialog.getByRole("textbox", { name: /to confirm/ }).fill(`${name}.zill.test`);
    await shoot(page, "backup-restore");
    await dialog.getByRole("button", { name: "Restore" }).click();
    await expect(dialog).toBeHidden();

    await instanceTab(page, "History").click();
    const restore = page.getByRole("row").filter({ has: page.locator('[data-kind="restore"]') });
    await expect(restore).toContainText("Succeeded", { timeout: 5 * 60_000 });
    await instanceStatus(page, "Running", 1);
    await expect.poll(() => statusOf("/web/login"), { timeout: 60_000, intervals: [2_000] }).toBe("200");
    const after = await odooIn(page, instance.path, instance.adminPassword);
    expect(after("res.partner", "search_count", [partners])).toBe(0);
    expect(after("ir.config_parameter", "get_param", ["database.is_neutralized"])).toBe("true");
  });

  const secondPath = await test.step("New instance from this backup… takes the cluster and a volume's size, and reaches Running", async () => {
    await instanceTab(page, "Backups").click();
    await page.getByRole("row").filter({ hasText: "Manual" }).getByRole("button", { name: /^Actions for / }).click();
    await page.getByRole("menuitem", { name: "New instance from this backup…" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "New instance" })).toBeVisible();
    await newInstanceHydrated(page);
    await expect(page.getByRole("radio", { name: /^A backup/ })).toBeChecked();
    await expect(page.getByRole("list", { name: "What it brings" })).toContainText("Odoo 17.0, which the new instance runs.");
    await expect(page.getByRole("combobox", { name: "Server" })).toContainText(cluster);
    const volume = page.getByRole("spinbutton", { name: "Volume size, in GB" });
    await volume.fill("5");
    await page.getByRole("textbox", { name: "Name", exact: true }).fill(second);
    await nothingMissing(page);
    await shoot(page, "new-instance-from-a-backup");
    await shoot(page, "new-instance-from-a-backup-volume", volume);
    await page.getByRole("button", { name: "Create instance" }).click();
    const dialog = page.getByRole("alertdialog", { name: `${second} starts from the backup` });
    await dialog.getByRole("button", { name: "Continue" }).click();
    await expect(page.getByRole("heading", { level: 1, name: second, exact: true })).toBeVisible();
    await instanceStatus(page, "Running", 15);
    await expect(page.getByRole("region", { name: "Instance", exact: true })).toContainText("Volume5 GB");
    const path = new URL(page.url()).pathname;
    await expect(header.getByRole("link", { name: "Open Odoo" })).toHaveAttribute("href", urlOf(second), { timeout: 3 * 60_000 });
    await expect.poll(() => statusOf("/web/login", urlOf(second)), { timeout: 2 * 60_000, intervals: [2_000] }).toBe("200");
    // The backup's users and data, neutralized.
    const copy = await odooIn(page, path, instance.adminPassword);
    expect(copy("res.partner", "search_count", [partners])).toBe(0);
    expect(copy("ir.config_parameter", "get_param", ["database.is_neutralized"])).toBe("true");
    return path;
  });

  await test.step("Copy database from… offers the cluster's other instance", async () => {
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Copy database from…" }).click();
    const dialog = page.getByRole("dialog", { name: `Copy a database into ${second}` });
    await expect(dialog.getByRole("combobox", { name: "Copy from" })).toContainText(name);
    await expect(dialog).toContainText("Odoo neutralizes the copy, and its mail is caught.");
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(dialog).toBeHidden();
  });

  /** On an instance's page: its removal's dialog, open, which keeps nothing and offers what `supports` says. */
  async function removal(of: string) {
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Remove instance…" }).click();
    const dialog = page.getByRole("alertdialog", { name: `Remove ${of}?` });
    await expect(dialog).toContainText("and its database and filestore with them.");
    await expect(dialog.getByRole("checkbox")).toHaveCount(2);
    await expect(dialog.getByRole("checkbox", { name: /^Keep/ })).toHaveCount(0);
    return dialog;
  }
  const listed = async () => ((await (await page.request.get(`/api${team}/instances`)).json()) as unknown[]).length;

  await test.step("the second is removed, with a final backup first", async () => {
    const dialog = await removal(second);
    await dialog.getByRole("checkbox", { name: "Take a final backup first" }).click();
    await shoot(page, "instance-remove");
    await dialog.getByRole("button", { name: `Back up and remove ${second}`, exact: true }).click();
    await expect(page).toHaveURL(/\/instances$/);
    await expect.poll(listed, { timeout: 5 * 60_000, intervals: [2_000] }).toBe(1);
    await expect.poll(() => statusOf("/web/login", urlOf(second)), { timeout: 60_000, intervals: [2_000] }).toBe("404");
    const { status } = await page.request.get(`/api${secondPath}`).then((response) => ({ status: response.status() }));
    expect(status).toBe(404);
    const backups = (await (await page.request.get(`/api${team}/backups?status=success`)).json()) as { name: string }[];
    expect(backups.map((backup) => backup.name)).toEqual([second, name]); // newest first
  });

  await test.step("Settings has the backup storage and Production", async () => {
    await page.goto(`${instance.path}/settings`);
    await expect(page.getByText(/^On: mail is sent, a backup runs daily/).filter({ visible: true })).toBeVisible();
    await expect(page.getByRole("combobox", { name: "Backup storage" })).toContainText("Default (Backups)");
    await shoot(page, "instance-settings", page.getByRole("switch", { name: "Production" }));
  });

  await test.step("stopped, its site answers 503; started, 200", async () => {
    await page.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Stop…" }).click();
    await page.getByRole("alertdialog", { name: `Stop ${name}?` }).getByRole("button", { name: "Stop", exact: true }).click();
    await instanceStatus(page, "Stopped", 5);
    await expect.poll(() => statusOf("/web/login"), { timeout: 60_000, intervals: [2_000] }).toBe("503");
    await instanceTab(page, "Logs").click();
    await expect(page.getByRole("log", { name: "Odoo log" })).toContainText("No pod of this instance is running");
    await shoot(page, "instance-logs-stopped");
    await page.getByRole("region", { name: `${name} is stopped` }).getByRole("button", { name: "Start", exact: true }).click();
    await instanceStatus(page, "Running", 5);
    await expect.poll(() => statusOf("/web/login"), { timeout: 2 * 60_000, intervals: [2_000] }).toBe("200");
  });

  await test.step("removed, and its backups with it: its site is gone", async () => {
    const dialog = await removal(name);
    await dialog.getByRole("checkbox", { name: "Delete its backups" }).click();
    await dialog.getByRole("button", { name: `Remove ${name} and its backups`, exact: true }).click();
    await expect(page).toHaveURL(/\/instances$/);
    await expect.poll(listed, { timeout: 5 * 60_000, intervals: [2_000] }).toBe(0);
    await expect.poll(() => statusOf("/web/login"), { timeout: 60_000, intervals: [2_000] }).toBe("404");
  });

  await test.step("the cluster removed from Zillsh", async () => {
    await page.goto(`${team}/servers`);
    await page.getByRole("link", { name: cluster, exact: true }).click();
    await expect(page.getByRole("heading", { level: 1, name: cluster, exact: true })).toBeVisible();
    await header.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Remove cluster…" }).click();
    await page.getByRole("alertdialog", { name: `Remove ${cluster}?` }).getByRole("button", { name: "Remove cluster" }).click();
    await expect(page).toHaveURL(/\/servers$/);
    await expect(page.getByText("No servers yet.").filter({ visible: true })).toBeVisible();
  });
});
