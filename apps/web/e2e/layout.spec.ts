import { expect, test, type Page } from "@playwright/test";
import { admin, teamPathOf, teamUrl } from "./test-user";

// The layout system's fixed positions (the design's "Layout system (hard rule)"),
// checked on every page an owner reaches. Runs last, on what the projects before it
// leave: web-1 and its runs, the deployed project with its main instance, its
// builds, backups and activity. A fresh team of its own gives the empty lists.

/** A page to check; `paginated` when its primary list must show a pager. */
type Entry = { name: string; path: string; paginated?: boolean };

const widths = [1280, 1920];

test("every page keeps the layout's positions", async ({ page }) => {
  test.setTimeout(20 * 60_000); // about 25 pages, each compiled on its first visit by next dev

  await page.goto("/"); // opens the last team used, Ops here, on its Overview
  await expect(page).toHaveURL(teamUrl);
  const team = teamPathOf(page.url());
  const entries: Entry[] = [
    { name: "Overview", path: team },
    { name: "Teams", path: "/teams", paginated: true },
    { name: "Projects", path: `${team}/projects`, paginated: true },
    { name: "Servers", path: `${team}/servers`, paginated: true },
    { name: "Activity", path: `${team}/activity`, paginated: true },
  ];

  // Records and their tabs, found as a user finds them.
  const project = await firstRowLink(page, `${team}/projects`);
  entries.push(...(await recordTabs(page, project, "Project", ["Builds", "Backups"])));
  await page.goto(project);
  const instance = await page.locator('a[href*="/instances/"]').first().getAttribute("href");
  expect(instance, "the pipeline links to the deployed instance").toBeTruthy();
  entries.push(...(await recordTabs(page, instance!, "Instance", ["Builds", "Backups"])));
  entries.push({ name: "A server", path: await firstRowLink(page, `${team}/servers`), paginated: true });
  entries.push(...(await recordTabs(page, `${team}/settings/general`, "Team settings", ["Members"])));

  // Empty lists, in a team with nothing in it yet.
  await page.goto("/teams/new");
  // Type once the form is hydrated, or it takes the name for its starting value and
  // keeps Create team disabled. The header's switcher is enabled once it is.
  await expect(page.getByRole("button", { name: "Choose a team" })).toBeEnabled();
  await page.getByRole("textbox", { name: "Team name" }).fill("Untouched");
  await page.getByRole("button", { name: "Create team" }).click();
  await expect(page.getByRole("button", { name: "Team Untouched" })).toBeVisible();
  const empty = teamPathOf(page.url());
  const emptyEntries: Entry[] = [
    { name: "Projects, none yet", path: `${empty}/projects`, paginated: true },
    { name: "Servers, none yet", path: `${empty}/servers`, paginated: true },
    { name: "Activity, none yet", path: `${empty}/activity`, paginated: true },
  ];

  for (const entry of entries) await check(page, entry);
  // An empty team's Overview is one card that says where to start, not lists.
  await check(page, { name: "Overview, empty team", path: empty });
  await expect(page.getByRole("region", { name: "Get started" })).toBeVisible();
  for (const entry of emptyEntries) {
    await check(page, entry);
    await test.step(`${entry.name}: the empty state is inside the list's card`, async () => {
      const lists = await listsOf(page);
      expect.soft(lists.length, `${entry.name}: a list card`).toBeGreaterThan(0);
      expect.soft(lists.map((list) => list.rows), `${entry.name}: no rows`).toEqual(lists.map(() => 0));
    });
  }

  // The Overview, with data and empty, at both widths, for the owner (T-053).
  for (const [name, path] of [
    ["with-data", team],
    ["empty", empty],
  ]) {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(path);
      await page.locator("[data-page-header]:visible").first().waitFor();
      await expect(page.locator('[aria-busy="true"]:visible')).toHaveCount(0);
      await expect(page.getByLabel("Loading activity")).toHaveCount(0);
      await page.screenshot({ path: `test-results/overview/${name}-${width}.png`, fullPage: true, animations: "disabled" });
    }
  }
});

/** The href of the first row of the list at `path`: the record it opens. */
async function firstRowLink(page: Page, path: string) {
  await page.goto(path);
  const rows = page.locator('[data-list="primary"] tbody tr');
  const href = await rows.first().locator("a[href]").first().getAttribute("href");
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

/**
 * Every visible list card in page order: its kind (data-list="primary" or
 * "secondary"), its rows, its text, and the toolbar right before it, if any, with
 * the right edges of the toolbar and of its pager.
 */
function listsOf(page: Page) {
  return page.evaluate(() => {
    const shown = (element: Element) => element.getClientRects().length > 0;
    type Bar = { right: number; pager?: number };
    const lists: { kind: string | null; rows: number; text: string; bordered: boolean; toolbar?: Bar }[] = [];
    let toolbar: Bar | undefined; // a toolbar belongs to the list after it
    for (const element of document.querySelectorAll("[data-list], [data-list-toolbar]")) {
      if (!shown(element)) continue;
      if (element.matches("[data-list-toolbar]")) {
        const pager = element.querySelector("[data-pager]");
        toolbar = { right: element.getBoundingClientRect().right, pager: pager?.getBoundingClientRect().right };
        continue;
      }
      lists.push({
        kind: element.getAttribute("data-list"),
        rows: element.querySelectorAll("tbody tr").length,
        text: element.textContent?.trim() ?? "",
        bordered: parseFloat(getComputedStyle(element).borderTopWidth) >= 1,
        toolbar,
      });
      toolbar = undefined;
    }
    return lists;
  });
}

/** Buttons and menu items that delete or remove, outside a "⋯" menu, a danger zone or a confirm dialog. */
function misplacedDestructive(page: Page) {
  return page.evaluate(() => {
    const allowed = '[role="menu"], [data-danger-zone], [role="alertdialog"]';
    const shown = (element: Element) => element.getClientRects().length > 0;
    const named = /^(Delete|Remove|Revoke)\b/i;
    return [...document.querySelectorAll('[data-destructive], button, [role="menuitem"]')]
      .filter((element) => shown(element) && !element.closest(allowed))
      .filter((element) => element.matches("[data-destructive]") || named.test(element.textContent?.trim() ?? ""))
      .map((element) => element.textContent?.trim());
  });
}

async function check(page: Page, { name, path, paginated }: Entry) {
  await test.step(name, async () => {
    await page.setViewportSize({ width: widths[0], height: 900 });
    await page.goto(path);
    await page.locator("[data-page-header]:visible").first().waitFor();
    await expect(page.locator('[aria-busy="true"]:visible')).toHaveCount(0);
    await expect(page.getByRole("banner").getByRole("button", { name: admin.name })).toBeVisible();

    // One page header; at most one primary action.
    await expect.soft(page.locator("[data-page-header]:visible"), `${name}: one page header`).toHaveCount(1);
    expect
      .soft(await page.locator("[data-primary-action]:visible").count(), `${name}: at most one primary action`)
      .toBeLessThanOrEqual(1);

    // Delete and remove only in a "⋯" menu, a danger zone or a confirm dialog, and last in a menu.
    expect.soft(await misplacedDestructive(page), `${name}: destructive actions in their places`).toEqual([]);
    const more = page.locator("[data-page-actions]").getByRole("button", { name: "More actions" });
    if (await more.isVisible()) {
      await more.click();
      const items = page.getByRole("menu").getByRole("menuitem");
      await expect(items.first()).toBeVisible();
      const destructive = await items.evaluateAll((all) => all.map((item) => item.hasAttribute("data-destructive")));
      const ordered = [...destructive].sort((a, b) => Number(a) - Number(b));
      expect.soft(destructive, `${name}: destructive menu items last`).toEqual(ordered);
      expect.soft(await misplacedDestructive(page), `${name}: destructive actions with the menu open`).toEqual([]);
      // Escape to the menu itself: the Shell tab's terminal takes the page's focus.
      await page.getByRole("menu").press("Escape");
      await expect(page.getByRole("menu")).toHaveCount(0);
    }

    // The search is the toolbar's first control.
    const toolbars = page.locator("[data-list-toolbar]:visible");
    const searchFirst = await toolbars.evaluateAll((bars) =>
      bars.map((bar) => {
        const first = bar.querySelector('a[href], button, input, select, textarea, [tabindex]:not([tabindex="-1"])');
        return first instanceof HTMLInputElement && first.type === "search";
      }),
    );
    expect.soft(searchFirst, `${name}: search first in every toolbar`).toEqual(searchFirst.map(() => true));

    // Lists: at most one primary list, with its toolbar once it shows rows; a secondary
    // list has a heading with its count instead; an empty list shows its state in its card.
    const lists = await listsOf(page);
    const primary = lists.filter((list) => list.kind === "primary");
    expect.soft(primary.length, `${name}: at most one primary list`).toBeLessThanOrEqual(1);
    for (const [index, list] of lists.entries()) {
      const which = `${name}: list ${index + 1} (${list.kind})`;
      expect.soft(["primary", "secondary"], `${which} is primary or secondary`).toContain(list.kind);
      if (list.kind === "primary" && list.rows > 0) expect.soft(list.toolbar, `${which} has its toolbar`).toBeDefined();
      if (list.kind === "secondary") expect.soft(list.toolbar, `${which} has a heading, no toolbar`).toBeUndefined();
      if (list.rows === 0) expect.soft(list.text, `${which} shows its empty state`).not.toBe("");
      expect.soft(list.bordered, `${which} is a card`).toBe(true);
    }

    // A paginated page's primary list shows its pager at the right end of its toolbar, always.
    if (paginated) {
      const bar = primary[0]?.toolbar;
      expect.soft(bar?.pager, `${name}: a pager in the primary list's toolbar`).toBeDefined();
      if (bar?.pager !== undefined) {
        expect.soft(Math.abs(bar.right - bar.pager), `${name}: pager at the right end`).toBeLessThanOrEqual(1);
      }
    }

    for (const width of widths) await checkAlignment(page, name, width);
  });
}

/**
 * The page lines up with the app header at `width`: the page header, toolbars and
 * list cards start where the Zillsh mark does; the header's last action, toolbars and
 * list cards end where the user menu does. The primary action is the last action,
 * or only the "⋯" follows it.
 */
async function checkAlignment(page: Page, name: string, width: number) {
  await page.setViewportSize({ width, height: 900 });
  const banner = page.getByRole("banner");
  const mark = (await banner.getByRole("link", { name: "Zillsh", exact: true }).boundingBox())!;
  const user = (await banner.getByRole("button", { name: admin.name }).boundingBox())!;
  const edges = { left: mark.x, right: user.x + user.width };

  const measured = await page.evaluate(() => {
    const shown = (element: Element) => element.getClientRects().length > 0;
    const box = (element: Element | null | undefined) => {
      if (!element) return undefined;
      const { left, right } = element.getBoundingClientRect();
      return { left, right };
    };
    const header = [...document.querySelectorAll("[data-page-header]")].find(shown);
    const actions = header?.querySelector("[data-page-actions]");
    const primary = actions?.querySelector("[data-primary-action]");
    return {
      header: box(header),
      lastAction: box(actions?.lastElementChild),
      // What follows the primary action: nothing, or only the "⋯" button.
      afterPrimary: primary
        ? [...actions!.children]
            .slice([...actions!.children].indexOf(primary) + 1)
            .map((element) => element.getAttribute("aria-label"))
        : [],
      blocks: [...document.querySelectorAll("[data-list-toolbar], [data-list]")].filter(shown).map((el) => ({
        what: el.matches("[data-list]") ? "list card" : "toolbar",
        ...box(el)!,
      })),
    };
  });

  const near = (a: number, b: number) => Math.abs(a - b) <= 1;
  const at = `${name} at ${width}px`;
  expect.soft(measured.header && near(measured.header.left, edges.left), `${at}: page header's left edge`).toBe(true);
  if (measured.lastAction) {
    const right = near(measured.lastAction.right, edges.right);
    expect.soft(right, `${at}: the header's actions end at the right edge`).toBe(true);
  }
  expect.soft(measured.afterPrimary, `${at}: the primary action is rightmost, then only "⋯"`).toEqual(
    measured.afterPrimary.length ? ["More actions"] : [],
  );
  for (const block of measured.blocks) {
    const spans = near(block.left, edges.left) && near(block.right, edges.right);
    expect.soft(spans, `${at}: ${block.what} spans the content edges`).toBe(true);
  }
}
