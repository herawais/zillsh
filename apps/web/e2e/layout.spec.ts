import { expect, test, type Page } from "@playwright/test";
import { sharedInstance } from "./helpers";
import { admin, teamPathOf, teamUrl } from "./test-user";

// The layout system's fixed positions (the design's "Layout system (hard rule)"),
// and the full-width rule (decision 0004, point 13), checked on every page an owner
// reaches. Runs last, on what the projects before it leave: web-1 and its runs, shop,
// production, with its repository, updates, backups, settings versions and activity. A
// fresh team of its own gives the empty lists.

/**
 * A page to check; `paginated` when its primary list must show a pager; `prepare`
 * brings the page to the view to check, as a user does, once it has loaded.
 */
type Entry = { name: string; path: string; paginated?: boolean; prepare?: (page: Page) => Promise<void> };

/** The full-width rule's viewport first, then the other widths everything must line up at. */
const widths = [1440, 1280, 1920];
/** Below `lg`, where sections stack and nothing may overflow sideways. */
const narrow = 768;

test("every page keeps the layout's positions", async ({ page }) => {
  test.setTimeout(30 * 60_000); // about 30 pages, each compiled on its first visit by next dev
  // Leaving a form with unsaved changes (the Settings entry types in one) asks first: leave.
  page.on("dialog", (dialog) => void dialog.accept());

  await page.goto("/"); // opens the last team used, Ops here, on its Overview
  await expect(page).toHaveURL(teamUrl);
  const team = teamPathOf(page.url());
  const entries: Entry[] = [
    { name: "Overview", path: team },
    { name: "Teams", path: "/teams", paginated: true },
    { name: "Instances, as cards", path: `${team}/instances`, paginated: true },
    { name: "Instances, as a list", path: `${team}/instances?view=list`, paginated: true },
    { name: "Servers", path: `${team}/servers`, paginated: true },
    { name: "Activity", path: `${team}/activity`, paginated: true },
  ];

  // Records and their tabs, found as a user finds them: the instance from its card.
  const instance = await firstCardLink(page, `${team}/instances`);
  entries.push(...(await recordTabs(page, instance, "Instance", ["Updates", "Backups"])));
  const update = await firstRowLink(page, `${instance}/updates`);
  entries.push({ name: "Instance: an update", path: update });
  // The Settings tab's other views, on shop, whose odoo.conf e2e/settings.spec.ts changed:
  // its History in the panel, and a version beside the current file, at full width.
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
  await page.goto("/teams");
  await page.getByRole("link", { name: "Watch", exact: true }).click();
  await expect(page.getByRole("button", { name: "Team Watch" })).toBeVisible();
  const watch = await firstCardLink(page, `${teamPathOf(page.url())}/instances`);
  entries.push({ name: "Instance off production: Mail", path: `${watch}/mail` });
  // Ops has no destination: "receiver", in team Webhooks (e2e/monitoring.spec.ts), is one.
  await page.goto("/teams");
  await page.getByRole("link", { name: "Webhooks", exact: true }).click();
  await expect(page.getByRole("button", { name: "Team Webhooks" })).toBeVisible();
  entries.push({
    name: "Team settings: Notifications, with a destination",
    path: `${teamPathOf(page.url())}/settings/notifications`,
  });
  entries.push({ name: "A server", path: await firstRowLink(page, `${team}/servers`), paginated: true });
  entries.push(...(await recordTabs(page, `${team}/settings/general`, "Team settings", ["Members"])));
  // Form pages, in two-column sections like every Settings tab above.
  entries.push(
    { name: "New team", path: "/teams/new" },
    { name: "Add server", path: `${team}/servers/new` },
    { name: "New instance", path: `${team}/instances/new` },
  );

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
    { name: "Instances, none yet", path: `${empty}/instances`, paginated: true },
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
  await check(page, { name: "New instance, no server yet", path: `${empty}/instances/new` });

  // The Overview, with data and empty, at each width, for the owner (T-053).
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

/** Opens odoo.conf's History, on an instance's Settings tab; clicks again until the page has hydrated. */
async function openHistory(page: Page) {
  const conf = page.getByRole("region", { name: "Odoo configuration" });
  await expect(async () => {
    await conf.getByRole("button", { name: "History" }).click();
    await expect(conf.getByRole("list", { name: "Versions of odoo.conf" })).toBeVisible({ timeout: 1_000 });
  }).toPass({ timeout: 30_000 });
}

/** The href of the first card of the Instances list at `path`, in its card view: the instance it opens. */
async function firstCardLink(page: Page, path: string) {
  await page.goto(path);
  const href = await page.locator("[data-card-grid] [data-card]").first().locator("a[href]").first().getAttribute("href");
  expect(href, `${path} shows an instance to open`).toBeTruthy();
  return href!;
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

/**
 * Every visible list card in page order: its kind (data-list="primary" or
 * "secondary"), its rows, its text, and the toolbar right before it, if any, with
 * the right edges of the toolbar and of its pager. A list of cards (CardGrid) has
 * its cards for rows, and is a card when each of its cards is.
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
      const bordered = (box: Element) => parseFloat(getComputedStyle(box).borderTopWidth) >= 1;
      const cards = element.matches("[data-card-grid]") ? [...element.querySelectorAll(":scope > [data-card]")] : [];
      lists.push({
        kind: element.getAttribute("data-list"),
        rows: cards.length || element.querySelectorAll("tbody tr").length,
        text: element.textContent?.trim() ?? "",
        bordered: cards.length
          ? cards.every((card) => card.firstElementChild !== null && bordered(card.firstElementChild))
          : bordered(element),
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

async function check(page: Page, { name, path, paginated, prepare }: Entry) {
  await test.step(name, async () => {
    await page.setViewportSize({ width: widths[0], height: 900 });
    await page.goto(path);
    await page.locator("[data-page-header]:visible").first().waitFor();
    await expect(page.locator('[aria-busy="true"]:visible')).toHaveCount(0);
    await expect(page.getByRole("banner").getByRole("button", { name: admin.name })).toBeVisible();
    if (prepare) await prepare(page);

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

    await checkFullWidth(page, name);
    for (const width of widths) await checkAlignment(page, name, width);
    await checkNarrow(page, name);
  });
}

/**
 * The full-width rule, at 1440px: every section is in two columns (a wide one, the
 * side-by-side diff's, has its title above a panel as wide as the section), and
 * nothing in `main` has a max-width below the content width, except inside dialogs,
 * menus, popovers and tooltips, and text cut short with an ellipsis. Saves the
 * page's screenshot.
 */
async function checkFullWidth(page: Page, name: string) {
  const width = widths[0];
  await page.setViewportSize({ width, height: 900 });
  const edges = await contentEdges(page);
  const measured = await page.evaluate(
    (content) => {
      const shown = (element: Element) => element.getClientRects().length > 0;
      const describe = (element: Element) =>
        `<${element.tagName.toLowerCase()}> ${element.getAttribute("aria-label") ?? element.getAttribute("class")?.slice(0, 100)}`;
      const main = document.querySelector("main")!;
      const floating =
        '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="tooltip"], [data-slot="popover-content"]';
      const narrowed = [...main.querySelectorAll("*")]
        .filter((element) => shown(element) && !element.closest(floating))
        .flatMap((element) => {
          const style = getComputedStyle(element);
          const max = style.maxWidth;
          if (max === "none" || style.textOverflow === "ellipsis") return [];
          const below = max.endsWith("px")
            ? parseFloat(max) < content - 1
            : max.endsWith("%")
              ? parseFloat(max) < 100
              : true; // calc() and the like: say what it is
          return below ? [`${describe(element)}: max-width ${max}`] : [];
        });
      const sections = [...main.querySelectorAll("[data-form-section]")].filter(shown).map((section) => {
        const box = section.getBoundingClientRect();
        const heading = section.querySelector("[data-form-section-heading]")!.getBoundingClientRect();
        const panel = section.querySelector("[data-form-panel]")!.getBoundingClientRect();
        const wide = section.hasAttribute("data-form-section-wide");
        return {
          title: section.getAttribute("aria-label"),
          wide,
          columns: wide
            ? panel.top >= heading.bottom - 1 &&
              Math.abs(panel.left - box.left) <= 1 &&
              Math.abs(panel.right - box.right) <= 1
            : panel.left >= heading.right && Math.abs(panel.top - heading.top) <= 1,
        };
      });
      return { narrowed, sections };
    },
    edges.right - edges.left,
  );
  const at = `${name} at ${width}px`;
  expect.soft(measured.narrowed, `${at}: nothing in main narrower than the content width`).toEqual([]);
  for (const section of measured.sections) {
    const layout = section.wide ? "its title above its panel, which spans it" : "its title beside its panel";
    expect.soft(section.columns, `${at}: the "${section.title}" section has ${layout}`).toBe(true);
  }
  const file = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  await page.screenshot({ path: `test-results/layout/${file}-${width}.png`, fullPage: true, animations: "disabled" });
}

/** Below `lg`: each section's panel goes under its title, and nothing overflows sideways. */
async function checkNarrow(page: Page, name: string) {
  await page.setViewportSize({ width: narrow, height: 900 });
  // Charts and the shell's terminal follow their container's new size a frame later.
  await page
    .waitForFunction(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth, null, {
      timeout: 5_000,
    })
    .catch(() => {}); // measured, and reported, below
  const measured = await page.evaluate(() => {
    const shown = (element: Element) => element.getClientRects().length > 0;
    const describe = (element: Element) =>
      `<${element.tagName.toLowerCase()}> ${element.getAttribute("aria-label") ?? element.getAttribute("class")?.slice(0, 100)}`;
    const root = document.documentElement;
    const sections = [...document.querySelectorAll("main [data-form-section]")].filter(shown).map((section) => {
      const box = section.getBoundingClientRect();
      const heading = section.querySelector("[data-form-section-heading]")!.getBoundingClientRect();
      const panel = section.querySelector("[data-form-panel]")!.getBoundingClientRect();
      return {
        title: section.getAttribute("aria-label"),
        stacked:
          panel.top >= heading.bottom - 1 && Math.abs(panel.left - box.left) <= 1 && Math.abs(panel.right - box.right) <= 1,
      };
    });
    const overflowing =
      root.scrollWidth > root.clientWidth
        ? [...document.querySelectorAll("body *")]
            .filter((element) => shown(element) && element.getBoundingClientRect().right > root.clientWidth + 1)
            .slice(0, 5)
            .map(describe)
        : [];
    return { sections, scrollWidth: root.scrollWidth, clientWidth: root.clientWidth, overflowing };
  });
  const at = `${name} at ${narrow}px`;
  for (const section of measured.sections) {
    expect.soft(section.stacked, `${at}: the "${section.title}" section stacks`).toBe(true);
  }
  expect
    .soft(measured.scrollWidth, `${at}: nothing overflows sideways: ${measured.overflowing.join("; ")}`)
    .toBeLessThanOrEqual(measured.clientWidth);
}

/** The app header's content edges: the Zillsh mark's left edge and the user menu's right edge. */
async function contentEdges(page: Page) {
  const banner = page.getByRole("banner");
  const mark = (await banner.getByRole("link", { name: "Zillsh", exact: true }).boundingBox())!;
  const user = (await banner.getByRole("button", { name: admin.name }).boundingBox())!;
  return { left: mark.x, right: user.x + user.width };
}

/**
 * The page lines up with the app header at `width`: the page header, toolbars, list
 * cards, form footers and a wide section's panel start where the Zillsh mark does; the page header, its last
 * action, toolbars, list cards, form footers and every form section's panel end where
 * the user menu does. The primary action is the last action, or only the "⋯" follows it.
 */
async function checkAlignment(page: Page, name: string, width: number) {
  await page.setViewportSize({ width, height: 900 });
  const edges = await contentEdges(page);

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
      blocks: [...document.querySelectorAll("main :is([data-list-toolbar], [data-list], [data-form-footer], [data-form-panel])")]
        .filter(shown)
        .map((el) => ({
          what: el.matches("[data-list]")
            ? "list card"
            : el.matches("[data-form-footer]")
              ? "form footer"
              : el.matches("[data-form-panel]")
                ? `"${el.closest("[data-form-section]")?.getAttribute("aria-label")}" section's panel`
                : "toolbar",
          // A section's panel starts at its second column, a wide section's at the content's
          // left edge, like everything else.
          panel: el.matches("[data-form-panel]") && !el.closest("[data-form-section-wide]"),
          ...box(el)!,
        })),
    };
  });

  const near = (a: number, b: number) => Math.abs(a - b) <= 1;
  const at = `${name} at ${width}px`;
  expect.soft(measured.header && near(measured.header.left, edges.left), `${at}: page header's left edge`).toBe(true);
  expect.soft(measured.header && near(measured.header.right, edges.right), `${at}: page header's right edge`).toBe(true);
  if (measured.lastAction) {
    const right = near(measured.lastAction.right, edges.right);
    expect.soft(right, `${at}: the header's actions end at the right edge`).toBe(true);
  }
  expect.soft(measured.afterPrimary, `${at}: the primary action is rightmost, then only "⋯"`).toEqual(
    measured.afterPrimary.length ? ["More actions"] : [],
  );
  for (const block of measured.blocks) {
    const right = near(block.right, edges.right) && measured.header !== undefined && near(block.right, measured.header.right);
    expect.soft(right, `${at}: the ${block.what} ends at the page header's right edge`).toBe(true);
    if (!block.panel) expect.soft(near(block.left, edges.left), `${at}: the ${block.what} starts at the left edge`).toBe(true);
  }
}
