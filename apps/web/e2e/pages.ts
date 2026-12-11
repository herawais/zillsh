import { expect, type Page } from "@playwright/test";
import { sharedInstance } from "./helpers";
import { teamPathOf, teamUrl } from "./test-user";

// Every page an owner reaches, as e2e/layout.spec.ts walks them and e2e/screenshots.spec.ts
// photographs them. Run last, on what the projects before leave: web-1 and its runs,
// shop, production, with its repository, updates, backups, settings versions and
// activity. A team of its own, "Untouched", gives the empty lists.

/**
 * A page to check; `paginated` when its primary list must show a pager; `prepare`
 * brings the page to the view to check, as a user does, once it has loaded; `empty`
 * for a page of the team with nothing in it.
 */
export type Entry = {
  name: string;
  path: string;
  paginated?: boolean;
  empty?: boolean;
  prepare?: (page: Page) => Promise<void>;
};

/** The pages to walk, found as a user finds them. */
export async function pagesToWalk(page: Page): Promise<Entry[]> {
  await page.goto("/"); // opens the last team used, Ops here, on its Overview
  await expect(page).toHaveURL(teamUrl);
  const team = teamPathOf(page.url());
  const entries: Entry[] = [
    { name: "Overview", path: team },
    { name: "Teams", path: "/teams", paginated: true },
    { name: "Instances, as a list", path: `${team}/instances`, paginated: true },
    { name: "Instances, as cards", path: `${team}/instances?view=cards`, paginated: true },
    { name: "Servers", path: `${team}/servers`, paginated: true },
    { name: "Activity", path: `${team}/activity`, paginated: true },
  ];

  // Records and their tabs: the instance from its row on the Instances list.
  const instance = await firstRowLink(page, `${team}/instances`);
  entries.push(...(await recordTabs(page, instance, "Instance", ["Updates", "Backups"])));
  const update = await firstRowLink(page, `${instance}/updates`);
  entries.push({ name: "Instance: an update", path: update });
  // The Settings tab's other views, on shop, whose odoo.conf e2e/settings.spec.ts changed:
  // its History, and a version beside the current file, at full width.
  const settings = `${sharedInstance("shop").path}/settings`;
  entries.push(
    {
      // Its sections' footers show once their form has changes.
      name: "Instance: Settings, odoo.conf with unsaved changes",
      path: settings,
      prepare: async (page) => {
        const form = page.locator('form[data-settings-file="odoo-conf"]');
        await form.getByRole("textbox", { name: "odoo.conf", exact: true }).click();
        await page.keyboard.press("ControlOrMeta+End");
        await page.keyboard.type("\n; layout check");
        await expect(form.locator("[data-form-footer]")).toBeVisible();
      },
    },
    { name: "Instance: Settings, odoo.conf's History", path: settings, prepare: openHistory },
    {
      name: "Instance: Settings, a version compared with the current file",
      path: settings,
      prepare: async (page) => {
        await openHistory(page);
        const conf = page.getByRole("region", { name: "Odoo configuration" });
        const older = conf.getByRole("list", { name: "Versions of odoo.conf" }).getByRole("listitem").nth(1);
        await older.getByRole("button", { name: /^Actions for/ }).click();
        await page.getByRole("menuitem", { name: "Compare with the current file" }).click();
        await expect(conf.getByRole("group", { name: "Comparison" })).toBeVisible();
      },
    },
  );
  // shop is production, which has no Mail tab: "watch", in team Watch (e2e/monitoring.spec.ts), has.
  const watch = await firstRowLink(page, `${await teamPath(page, "Watch")}/instances`);
  entries.push({ name: "Instance off production: Mail", path: `${watch}/mail` });
  // Ops has no destination: "receiver", in team Webhooks (e2e/monitoring.spec.ts), is one.
  entries.push({
    name: "Team settings: Notifications, with a destination",
    path: `${await teamPath(page, "Webhooks")}/settings/notifications`,
  });
  entries.push({ name: "A server", path: await firstRowLink(page, `${team}/servers`), paginated: true });
  entries.push(...(await recordTabs(page, `${team}/settings/general`, "Team settings", ["Members"])));
  // Form pages, in two-column sections like every Settings tab above.
  entries.push(
    { name: "New team", path: "/teams/new" },
    { name: "Add server", path: `${team}/servers/new` },
    { name: "New instance", path: `${team}/instances/new` },
  );

  // An empty team: its Overview is one panel that says where to start, then empty lists.
  const empty = await untouchedTeam(page);
  entries.push(
    { name: "Overview, empty team", path: empty, empty: true },
    { name: "Instances, none yet", path: `${empty}/instances`, paginated: true, empty: true },
    { name: "Servers, none yet", path: `${empty}/servers`, paginated: true, empty: true },
    { name: "Activity, none yet", path: `${empty}/activity`, paginated: true, empty: true },
    { name: "New instance, no server yet", path: `${empty}/instances/new`, empty: true },
  );
  return entries;
}

/** Opens a page and waits until it has loaded: its page bar shows, nothing is busy, the sidebar's user menu is there. */
export async function openPage(page: Page, path: string) {
  await page.goto(path);
  await page.locator("[data-page-bar]:visible").first().waitFor();
  await expect(page.locator('[aria-busy="true"]:visible')).toHaveCount(0);
}

/** A file name for an entry: "Instance: Settings" is "instance-settings". */
export function fileNameOf(name: string) {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

/** Opens odoo.conf's History, on an instance's Settings tab; clicks again until the page has hydrated. */
async function openHistory(page: Page) {
  const conf = page.getByRole("region", { name: "Odoo configuration" });
  await expect(async () => {
    await conf.getByRole("button", { name: "History" }).click();
    await expect(conf.getByRole("list", { name: "Versions of odoo.conf" })).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
}

/** The path of the user's team named `name`, from the teams list. */
async function teamPath(page: Page, name: string) {
  await page.goto("/teams");
  await page.getByRole("link", { name, exact: true }).click();
  await expect(page.getByRole("button", { name: `Team ${name}` })).toBeVisible();
  return teamPathOf(page.url());
}

/** "Untouched", a team with nothing in it: created on the first call, found on the next. */
async function untouchedTeam(page: Page) {
  await page.goto("/teams");
  const existing = page.getByRole("link", { name: "Untouched", exact: true });
  await expect(page.getByRole("heading", { level: 1, name: "Teams" })).toBeVisible();
  if ((await existing.count()) > 0) return teamPath(page, "Untouched");
  await page.goto("/teams/new");
  // Type once the form is hydrated, or it takes the name for its starting value and
  // keeps Create team disabled. The sidebar's switcher is enabled once it is.
  await expect(page.getByRole("button", { name: /choose a team/ })).toBeEnabled();
  await page.getByRole("textbox", { name: "Team name" }).fill("Untouched");
  await page.getByRole("button", { name: "Create team" }).click();
  await expect(page.getByRole("button", { name: "Team Untouched" })).toBeVisible();
  return teamPathOf(page.url());
}

/** The href of the first row of the list at `path`: the record it opens. */
async function firstRowLink(page: Page, path: string) {
  await page.goto(path);
  const rows = page.locator('[data-list="primary"] tbody tr');
  await expect(rows.first()).toBeVisible();
  // A row opens its record from its first link, or, without one, by a click.
  const link = await rows.first().locator("a[href]").first().getAttribute("href", { timeout: 2_000 }).catch(() => null);
  if (link) return link;
  const before = page.url();
  await rows.first().click();
  await expect(page).not.toHaveURL(before);
  const href = new URL(page.url()).pathname;
  expect(href, `${path} lists something to open`).toBeTruthy();
  return href!;
}

/** A record's tabs, from its "Sections" navigation; `paginated` names the tabs that list with a pager. */
async function recordTabs(page: Page, path: string, record: string, paginated: string[]): Promise<Entry[]> {
  await page.goto(path);
  const tabs = page.getByRole("navigation", { name: "Sections" }).getByRole("link");
  await expect(tabs.first()).toBeVisible();
  return tabs.evaluateAll(
    (links, { record, paginated }) =>
      links.map((link) => ({
        name: `${record}: ${link.textContent?.trim()}`,
        path: link.getAttribute("href")!,
        paginated: paginated.includes(link.textContent?.trim() ?? ""),
      })),
    { record, paginated },
  );
}
