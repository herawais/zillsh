import { expect, test, type Page } from "@playwright/test";
import { fileNameOf, openPage, pagesToWalk, type Entry } from "./pages";
import { admin } from "./test-user";

// The layout's fixed positions (the compact design's shell, page bar and kit) and the
// full-width rule (decision 0004, point 13, as M15 amends it), checked on every page an
// owner reaches (e2e/pages.ts). Runs last, on what the projects before it leave.

/** The full-width rule's viewport first, then the other widths everything must line up at. */
const widths = [1440, 1280, 1920];
/** Below 1024px the sidebar is hidden; below `lg` sections stack; nothing may overflow sideways. */
const narrow = 768;
/** Each band's inset from 768px: 24px. */
const inset = 24;

test("every page keeps the layout's positions", async ({ page }) => {
  test.setTimeout(30 * 60_000); // about 35 pages, each compiled on its first visit by next dev
  // Leaving a form with unsaved changes (the Settings entry types in one) asks first: leave.
  page.on("dialog", (dialog) => void dialog.accept());

  const entries = await pagesToWalk(page);
  for (const entry of entries) {
    await check(page, entry);
    if (entry.name === "Overview, empty team") {
      // One panel that says where to start, not lists.
      await expect(page.getByRole("region", { name: "Get started" })).toBeVisible();
    } else if (entry.empty && entry.paginated) {
      await test.step(`${entry.name}: the empty state is inside the list`, async () => {
        const lists = await listsOf(page);
        expect.soft(lists.length, `${entry.name}: a list`).toBeGreaterThan(0);
        expect.soft(lists.map((list) => list.rows), `${entry.name}: no rows`).toEqual(lists.map(() => 0));
      });
    }
  }

  // The Overview, with data and empty, at each width, for the owner (T-053).
  const overview = (name: string) => entries.find((entry) => entry.name === name)!.path;
  for (const [name, path] of [
    ["with-data", overview("Overview")],
    ["empty", overview("Overview, empty team")],
  ]) {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 900 });
      await openPage(page, path);
      await expect(page.getByLabel("Loading activity")).toHaveCount(0);
      await page.screenshot({ path: `test-results/overview/${name}-${width}.png`, fullPage: true, animations: "disabled" });
    }
  }
});

/**
 * Every visible list in page order: its kind (data-list="primary" or "secondary"),
 * its rows, its text, whether it is a grid of cards each with a border, and the
 * toolbar right before it, if any, with the right edges of the toolbar and of its
 * pager.
 */
function listsOf(page: Page) {
  return page.evaluate(() => {
    const shown = (element: Element) => element.getClientRects().length > 0;
    type Bar = { right: number; pager?: number };
    const lists: { kind: string | null; rows: number; text: string; cards: boolean; cardsBordered: boolean; toolbar?: Bar }[] =
      [];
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
        cards: cards.length > 0,
        cardsBordered: cards.every((card) => card.firstElementChild !== null && bordered(card.firstElementChild)),
        toolbar,
      });
      toolbar = undefined;
    }
    return lists;
  });
}

/**
 * The rows of every visible table list that are taller than one 36px line (a Line
 * under each may add a pixel): a cell that wraps makes its row grow.
 */
function tallRows(page: Page) {
  return page.evaluate(() =>
    [...document.querySelectorAll("main [data-list] tbody tr")]
      .filter((row) => row.getClientRects().length > 0)
      .map((row) => ({ height: row.getBoundingClientRect().height, text: row.textContent?.trim().slice(0, 60) }))
      .filter(({ height }) => height > 37)
      .map(({ height, text }) => `${Math.round(height)}px: ${text}`),
  );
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
    await openPage(page, path);
    await expect(sidebar(page).getByRole("button", { name: admin.name })).toBeVisible();
    if (prepare) await prepare(page);

    // One page bar, and one h1; at most one primary action.
    await expect.soft(page.locator("[data-page-bar]:visible"), `${name}: one page bar`).toHaveCount(1);
    await expect.soft(page.locator("main h1:visible"), `${name}: one h1`).toHaveCount(1);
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
    // list has a heading with its count instead; an empty list shows its state inside it.
    const lists = await listsOf(page);
    const primary = lists.filter((list) => list.kind === "primary");
    expect.soft(primary.length, `${name}: at most one primary list`).toBeLessThanOrEqual(1);
    for (const [index, list] of lists.entries()) {
      const which = `${name}: list ${index + 1} (${list.kind})`;
      expect.soft(["primary", "secondary"], `${which} is primary or secondary`).toContain(list.kind);
      if (list.kind === "primary" && list.rows > 0) expect.soft(list.toolbar, `${which} has its toolbar`).toBeDefined();
      if (list.kind === "secondary") expect.soft(list.toolbar, `${which} has a heading, no toolbar`).toBeUndefined();
      if (list.rows === 0) expect.soft(list.text, `${which} shows its empty state`).not.toBe("");
      if (list.cards) expect.soft(list.cardsBordered, `${which}: each card has a border`).toBe(true);
    }

    // A paginated page's primary list shows its pager at the right end of its toolbar, always.
    if (paginated) {
      const bar = primary[0]?.toolbar;
      expect.soft(bar?.pager, `${name}: a pager in the primary list's toolbar`).toBeDefined();
      if (bar?.pager !== undefined) {
        expect.soft(Math.abs(bar.right - inset - bar.pager), `${name}: pager at the right end`).toBeLessThanOrEqual(1);
      }
    }

    await checkFullWidth(page, name);
    for (const width of widths) await checkPositions(page, name, width);
    await checkNarrow(page, name);
  });
}

const sidebar = (page: Page) => page.getByRole("banner", { name: "Sidebar" });

/** The content area's edges: from the sidebar's right edge to the window's, scrollbar aside. */
function contentEdges(page: Page) {
  return page.evaluate(() => {
    const { left, right } = document.querySelector("main")!.getBoundingClientRect();
    return { left, right };
  });
}

/**
 * The full-width rule, at 1440px: every section is in two columns (a wide one, the
 * side-by-side diff's, has its title above fields as wide as the section's content),
 * and nothing in `main` has a max-width below the content width, except inside
 * dialogs, menus, popovers and tooltips, and text cut short with an ellipsis. Saves
 * the page's screenshot.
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
        const grid = section.firstElementChild!.getBoundingClientRect();
        const heading = section.querySelector("[data-form-section-heading]")!.getBoundingClientRect();
        const panel = section.querySelector("[data-form-panel]")!.getBoundingClientRect();
        const wide = section.hasAttribute("data-form-section-wide");
        return {
          title: section.getAttribute("aria-label"),
          wide,
          columns: wide
            ? panel.top >= heading.bottom - 1 &&
              Math.abs(panel.left - grid.left) <= 1 &&
              Math.abs(panel.right - grid.right) <= 1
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
    const layout = section.wide ? "its title above its fields, which span it" : "its title beside its fields";
    expect.soft(section.columns, `${at}: the "${section.title}" section has ${layout}`).toBe(true);
  }
  await page.screenshot({ path: `test-results/layout/${fileNameOf(name)}-${width}.png`, animations: "disabled" });
}

/**
 * The shell's positions at `width` (from 1024px): the sidebar at the left, 224px and
 * full height; the page bar at the top of the content, 44px and spanning it, its crumb
 * on the content's left line (24px in) and its last action at the content's right
 * padding; the record header, toolbars, lists, form sections and footers and the stat
 * strip edge to edge, a list's first column on the same left line, a section's fields
 * ending on the right line, list rows one 36px line. The primary action is the last
 * action, or only "⋯" follows it.
 */
async function checkPositions(page: Page, name: string, width: number) {
  await page.setViewportSize({ width, height: 900 });
  await page.evaluate(() => window.scrollTo(0, 0));
  const measured = await page.evaluate(() => {
    const shown = (element: Element) => element.getClientRects().length > 0;
    const box = (element: Element | null | undefined) => {
      if (!element) return undefined;
      const { left, right, top, width, height } = element.getBoundingClientRect();
      return { left, right, top, width, height };
    };
    const what = (element: Element) =>
      element.matches("[data-list]")
        ? "list"
        : element.matches("[data-form-footer]")
          ? "form footer"
          : element.matches("[data-form-section]")
            ? `"${element.getAttribute("aria-label")}" section`
            : element.matches("[data-record-header]")
              ? "record header"
              : element.matches("[data-stat-strip]")
                ? "stat strip"
                : "toolbar";
    const bar = [...document.querySelectorAll("[data-page-bar]")].find(shown);
    const actions = bar?.querySelector("[data-page-actions]");
    const primary = actions?.querySelector("[data-primary-action]");
    return {
      sidebar: box(document.getElementById("sidebar")),
      bar: box(bar),
      crumb: box(bar?.querySelector('nav[aria-label="Breadcrumb"] li')),
      lastAction: box(actions?.lastElementChild),
      // What follows the primary action: nothing, or only the "⋯" button.
      afterPrimary: primary
        ? [...actions!.children]
            .slice([...actions!.children].indexOf(primary) + 1)
            .map((element) => element.getAttribute("aria-label"))
        : [],
      bands: [
        ...document.querySelectorAll(
          "main :is([data-record-header], [data-list-toolbar], [data-list]:not([data-card-grid]), [data-form-section], [data-form-footer], [data-stat-strip])",
        ),
      ]
        .filter(shown)
        .map((element) => ({ what: what(element), ...box(element)! })),
      // Where the text of each table list's first column starts.
      firstColumns: [...document.querySelectorAll("main [data-list] thead th:first-child")].filter(shown).map((cell) => {
        return cell.getBoundingClientRect().left + parseFloat(getComputedStyle(cell).paddingLeft);
      }),
      panels: [...document.querySelectorAll("main [data-form-section] [data-form-panel]")].filter(shown).map((panel) => ({
        title: panel.closest("[data-form-section]")!.getAttribute("aria-label"),
        right: panel.getBoundingClientRect().right,
      })),
    };
  });
  const edges = await contentEdges(page);
  const near = (a: number | undefined, b: number) => a !== undefined && Math.abs(a - b) <= 1;
  const at = `${name} at ${width}px`;

  expect.soft(near(measured.sidebar?.left, 0), `${at}: the sidebar at the left`).toBe(true);
  expect.soft(near(measured.sidebar?.width, 224), `${at}: the sidebar is 224px wide`).toBe(true);
  expect.soft(near(measured.sidebar?.height, 900), `${at}: the sidebar is full height`).toBe(true);
  expect.soft(near(measured.sidebar?.right, edges.left), `${at}: the content starts at the sidebar's edge`).toBe(true);

  expect.soft(near(measured.bar?.top, 0), `${at}: the page bar at the top of the content`).toBe(true);
  expect.soft(near(measured.bar?.height, 44), `${at}: the page bar is 44px`).toBe(true);
  expect.soft(near(measured.bar?.left, edges.left), `${at}: the page bar's left edge`).toBe(true);
  expect.soft(near(measured.bar?.right, edges.right), `${at}: the page bar's right edge`).toBe(true);
  expect.soft(near(measured.crumb?.left, edges.left + inset), `${at}: the crumb on the content's left line`).toBe(true);
  if (measured.lastAction) {
    const right = near(measured.lastAction.right, edges.right - inset);
    expect.soft(right, `${at}: the bar's last action at the content's right padding`).toBe(true);
  }
  expect.soft(measured.afterPrimary, `${at}: the primary action is rightmost, then only "⋯"`).toEqual(
    measured.afterPrimary.length ? ["More actions"] : [],
  );

  for (const band of measured.bands) {
    expect.soft(near(band.left, edges.left), `${at}: the ${band.what} starts at the content's left edge`).toBe(true);
    expect.soft(near(band.right, edges.right), `${at}: the ${band.what} ends at the content's right edge`).toBe(true);
  }
  for (const left of measured.firstColumns) {
    expect.soft(near(left, edges.left + inset), `${at}: a list's first column on the content's left line`).toBe(true);
  }
  for (const panel of measured.panels) {
    const right = near(panel.right, edges.right - inset);
    expect.soft(right, `${at}: the "${panel.title}" section's fields end on the content's right line`).toBe(true);
  }
  expect.soft(await tallRows(page), `${at}: every list row is one 36px line`).toEqual([]);
}

/**
 * At 768px: the sidebar hidden, with the page bar's menu button to open it; each
 * section's fields under its title; nothing overflows sideways (a wide list scrolls
 * inside itself), and list rows stay one 36px line.
 */
async function checkNarrow(page: Page, name: string) {
  await page.setViewportSize({ width: narrow, height: 900 });
  // Charts and the shell's terminal follow their container's new size a frame later.
  await page
    .waitForFunction(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth, null, {
      timeout: 5_000,
    })
    .catch(() => {}); // measured, and reported, below
  const at = `${name} at ${narrow}px`;
  await expect.soft(sidebar(page), `${at}: the sidebar is hidden`).toBeHidden();
  const menu = page.locator("[data-page-bar]:visible").getByRole("button", { name: "Open navigation" });
  await expect.soft(menu, `${at}: the page bar's menu button`).toBeVisible();
  const measured = await page.evaluate(() => {
    const shown = (element: Element) => element.getClientRects().length > 0;
    const describe = (element: Element) =>
      `<${element.tagName.toLowerCase()}> ${element.getAttribute("aria-label") ?? element.getAttribute("class")?.slice(0, 100)}`;
    const root = document.documentElement;
    const sections = [...document.querySelectorAll("main [data-form-section]")].filter(shown).map((section) => {
      const grid = section.firstElementChild!.getBoundingClientRect();
      const heading = section.querySelector("[data-form-section-heading]")!.getBoundingClientRect();
      const panel = section.querySelector("[data-form-panel]")!.getBoundingClientRect();
      return {
        title: section.getAttribute("aria-label"),
        stacked:
          panel.top >= heading.bottom - 1 && Math.abs(panel.left - grid.left) <= 1 && Math.abs(panel.right - grid.right) <= 1,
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
  for (const section of measured.sections) {
    expect.soft(section.stacked, `${at}: the "${section.title}" section stacks`).toBe(true);
  }
  expect
    .soft(measured.scrollWidth, `${at}: nothing overflows sideways: ${measured.overflowing.join("; ")}`)
    .toBeLessThanOrEqual(measured.clientWidth);
  // No cell wraps: a wide list scrolls sideways inside itself, its rows still 36px.
  expect.soft(await tallRows(page), `${at}: every list row is one 36px line`).toEqual([]);
}
