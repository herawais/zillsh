import { expect, test } from "@playwright/test";
import { sharedInstance } from "./helpers";
import { fileNameOf, openPage, pagesToWalk } from "./pages";
import { admin } from "./test-user";

// Screenshots of every page e2e/layout.spec.ts walks, in light and dark at 1440×900,
// the Instances list at 768 and at 390, the command menu and the shortcuts dialog
// open on shop's page, and the top bar's bell and user menu open, for a design review. Skipped unless
// ZILL_E2E_SCREENSHOTS names the folder under test-results/ to save them in. Run it
// after the full suite, while its stack still has its data, on its own, so no later
// run clears test-results/:
//
//   dc run --rm -e ZILL_E2E_SCREENSHOTS=T-076 e2e npx playwright test --project screenshots --no-deps

const folder = process.env.ZILL_E2E_SCREENSHOTS;

test("every page, light and dark", async ({ page }) => {
  test.skip(!folder, "Set ZILL_E2E_SCREENSHOTS to the folder to save them in");
  test.setTimeout(30 * 60_000);
  page.on("dialog", (dialog) => void dialog.accept());

  const shoot = async (name: string, width: number) => {
    // next dev's own badge sits over the sidebar's foot: not part of the design.
    await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" });
    // The sidebar's counts load after the page.
    const sections = page.locator("#sidebar").getByRole("navigation", { name: "Main" });
    if ((await sections.getByRole("link").count()) > 0) {
      await expect(sections.getByRole("link", { name: /^Instances/ })).toHaveText(/\d/);
    }
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme }); // the theme follows the system's by default
      await expect(page.locator("html")).toHaveClass(new RegExp(`\\b${scheme}\\b`));
      await page.mouse.move(width - 1, 899); // no hover on what the shot shows
      await page.waitForTimeout(250); // colors change with a 150ms transition
      await page.screenshot({ path: `test-results/${folder}/${name}-${width}-${scheme}.png`, animations: "disabled" });
    }
  };

  const entries = await pagesToWalk(page);
  await page.setViewportSize({ width: 1440, height: 900 });
  for (const { name, path, prepare } of entries) {
    await test.step(name, async () => {
      await page.emulateMedia({ colorScheme: "light" });
      await openPage(page, path);
      if (prepare) await prepare(page);
      await expect(page.getByLabel("Loading activity")).toHaveCount(0);
      await shoot(fileNameOf(name), 1440);
    });
  }

  await test.step("The command menu and the keyboard shortcuts, on shop's page", async () => {
    await openPage(page, sharedInstance("shop").path);
    await page.keyboard.press("ControlOrMeta+k");
    const menu = page.getByRole("dialog", { name: "Command menu" });
    await expect(menu.locator("[cmdk-group-heading]").first()).toHaveText("Actions");
    await expect(menu.locator("[cmdk-group-heading]", { hasText: "Servers" })).toHaveCount(1);
    await shoot("command-menu", 1440);
    // A search: servers with their status glyphs, and teams.
    await menu.getByRole("combobox").fill("web");
    await expect(menu.getByRole("option", { name: /^web-1/ })).toBeVisible();
    await shoot("command-menu-search", 1440);
    await page.keyboard.press("Escape");
    await expect(menu).toBeHidden();
    await page.keyboard.press("?");
    await expect(page.getByRole("dialog", { name: "Keyboard shortcuts" })).toBeVisible();
    await shoot("keyboard-shortcuts", 1440);
    await page.keyboard.press("Escape");
  });

  await test.step("The top bar's bell and user menu, open on the Overview", async () => {
    await openPage(page, entries.find((entry) => entry.name === "Overview")!.path);
    const topBar = page.getByRole("banner", { name: "Top bar" });
    await topBar.getByRole("button", { name: /^Notifications/ }).click();
    await expect(page.getByRole("dialog", { name: "Notifications" })).toBeVisible();
    await shoot("notifications-open", 1440);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Notifications" })).toBeHidden();
    await topBar.getByRole("button", { name: admin.name }).click();
    await expect(page.getByRole("menuitem", { name: "Log out" })).toBeVisible();
    await shoot("user-menu-open", 1440);
    await page.keyboard.press("Escape");
  });

  await test.step("Instances, as a list, at 768, then at 390, where the search is an icon", async () => {
    const instances = entries.find((entry) => entry.name === "Instances, as a list")!.path;
    await page.setViewportSize({ width: 768, height: 900 });
    await openPage(page, instances);
    await shoot("instances-as-a-list", 768);
    await page.setViewportSize({ width: 390, height: 900 });
    await openPage(page, instances);
    await shoot("instances-as-a-list", 390);
  });
});
