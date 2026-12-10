import { expect, test, type Locator, type Page } from "@playwright/test";
import { instanceTab, newDeveloper, odoo, sharedInstance } from "./helpers";

// Runs in the "settings" project, after "backups": it edits shop's odoo.conf and
// requirements.txt through the Settings tab's editors, while no other playbook runs
// on the test server. shop is production by then, so every apply asks first.

test.describe.configure({ mode: "serial" });

/** A settings file's section and its form (the section, then its footer). */
function file(page: Page, kind: "odoo-conf" | "requirements") {
  const section = page.getByRole("region", { name: kind === "odoo-conf" ? "Odoo configuration" : "Python requirements" });
  const name = kind === "odoo-conf" ? "odoo.conf" : "requirements.txt";
  return {
    section,
    form: page.locator(`form[data-settings-file="${kind}"]`),
    editor: section.getByRole("textbox", { name, exact: true }),
  };
}

/**
 * Replaces the instance's own lines with `text`, as a user does: select all, then
 * type. Zillsh's locked lines stay, since only the editable part of a change applies.
 */
async function typeOwnLines(page: Page, editor: Locator, text: string) {
  await editor.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type(text);
}

/** Review changes, then Apply and restart, then the production confirm. */
async function reviewAndApply(page: Page, form: Locator, expectInEdit: string) {
  await form.getByRole("button", { name: "Review changes" }).click();
  const review = form.getByRole("group", { name: "Review" });
  await expect(review.getByRole("textbox", { name: "Live file" })).toBeVisible();
  await expect(review.getByRole("textbox", { name: "Your edit" })).toContainText(expectInEdit);
  await form.getByRole("button", { name: "Apply and restart" }).click();
  const confirm = page.getByRole("alertdialog", { name: "Apply and restart shop?" });
  await expect(confirm).toContainText("shop is production");
  await confirm.getByRole("button", { name: "Apply and restart" }).click();
}

/** Waits for "Applying…", then for the outcome in place. */
async function appliedIn(section: Locator, editor: Locator) {
  await expect(section.getByRole("status").filter({ hasText: "Applying…" })).toBeVisible();
  await expect(editor).toHaveAttribute("aria-readonly", "true");
  await expect(section.getByRole("status").filter({ hasText: "Applied" })).toBeVisible({ timeout: 5 * 60_000 });
  await expect(editor).not.toHaveAttribute("aria-readonly", "true");
}

const ownLines = "; Two workers for shop\nworkers = 2\nsmtp_password = e2e-not-a-secret";

test("an owner adds workers = 2 and a comment, reviews the diff, applies it, and watches it succeed", async ({ page }) => {
  test.setTimeout(10 * 60_000);
  const shop = sharedInstance("shop");
  await page.goto(`${shop.path}/settings`);
  const { section, form, editor } = file(page, "odoo-conf");
  // Zillsh's lines first, locked.
  await expect(editor).toContainText(`db_name = zill_${shop.id}`);
  await expect(section.locator(".cm-lockedLine").first()).toBeVisible();
  // Its footer shows once the form has changes.
  await expect(form.locator("[data-form-footer]")).toHaveCount(0);

  await typeOwnLines(page, editor, ownLines);
  await expect(form.getByText("Unsaved changes")).toBeVisible();
  await expect(editor).toContainText(`db_name = zill_${shop.id}`);
  await reviewAndApply(page, form, "workers = 2");
  await appliedIn(section, editor);

  // It stays across a reload, and Odoo answers with it.
  await page.reload();
  await expect(file(page, "odoo-conf").editor).toContainText("; Two workers for shop");
  expect(odoo(shop.hostname, shop.id, shop.adminPassword).count("res.users", [])).toBeGreaterThan(0);
});

test("workers = abc is refused on its line, and a change Odoo can't start with fails while the old file stays", async ({
  page,
}) => {
  test.setTimeout(10 * 60_000);
  const shop = sharedInstance("shop");
  await page.goto(`${shop.path}/settings`);
  const { section, form, editor } = file(page, "odoo-conf");

  await test.step("the API refuses workers = abc: the problem shows on its line, nothing is applied", async () => {
    await typeOwnLines(page, editor, "; Two workers for shop\nworkers = abc");
    await reviewAndApply(page, form, "workers = abc");
    await expect(section.locator(".cm-problemLine")).toHaveText("workers = abc");
    await expect(section.getByRole("alert")).toContainText("Line 2: workers must be a whole number");
    await form.getByRole("button", { name: "Cancel" }).click();
    await expect(editor).toContainText("workers = 2");
    await expect(editor).not.toContainText("workers = abc");
  });

  await test.step("db_maxconn = abc passes the API's rules, but Odoo can't start: the version fails, the old file stays", async () => {
    await typeOwnLines(page, editor, `${ownLines}\ndb_maxconn = abc`);
    await reviewAndApply(page, form, "db_maxconn = abc");
    await expect(section.getByRole("status").filter({ hasText: "Applying…" })).toBeVisible();
    const failed = section.getByRole("alert").filter({ hasText: "The last change failed" });
    await expect(failed).toBeVisible({ timeout: 5 * 60_000 });
    await expect(failed).toContainText("The previous file is still in place.");
    await expect(failed.getByLabel("Why it failed")).not.toBeEmpty();
    // This page's edit stays in the editor to fix; Cancel shows the file in place.
    await expect(form.getByText("Unsaved changes")).toBeVisible();
    await form.getByRole("button", { name: "Cancel" }).click();
    await expect(editor).toContainText("workers = 2");
    await expect(editor).not.toContainText("db_maxconn");
    expect(odoo(shop.hostname, shop.id, shop.adminPassword).count("res.users", [])).toBeGreaterThan(0);
  });
});

test("an owner restores the previous version from History, through the same review", async ({ page }) => {
  test.setTimeout(15 * 60_000);
  const shop = sharedInstance("shop");
  await page.goto(`${shop.path}/settings`);
  const { section, form, editor } = file(page, "odoo-conf");

  await test.step("apply workers = 3 on top", async () => {
    await typeOwnLines(page, editor, ownLines.replace("workers = 2", "workers = 3"));
    await reviewAndApply(page, form, "workers = 3");
    await appliedIn(section, editor);
  });

  await test.step("History lists when, who and status; the version before is restored", async () => {
    await section.getByRole("button", { name: "History" }).click();
    const versions = section.getByRole("list", { name: "Versions of odoo.conf" }).getByRole("listitem");
    await expect(versions.first()).toContainText("Applied");
    await expect(versions.first()).toContainText("Current");
    await expect(versions.nth(1)).toContainText("Failed");
    const previous = versions.nth(2);
    await expect(previous).toContainText("Applied");
    await previous.getByRole("button", { name: /^Actions for/ }).click();
    await page.getByRole("menuitem", { name: "Restore this version" }).click();

    const review = form.getByRole("group", { name: "Review" });
    await expect(review.getByRole("textbox", { name: "Live file" })).toContainText("workers = 3");
    await expect(review.getByRole("textbox", { name: /^Version of / })).toContainText("workers = 2");
    await form.getByRole("button", { name: "Apply and restart" }).click();
    await page.getByRole("alertdialog", { name: "Apply and restart shop?" }).getByRole("button", { name: "Apply and restart" }).click();
    await appliedIn(section, editor);
    await expect(editor).toContainText("workers = 2");
  });
});

test("an owner adds tabulate==0.9.0 to the Python requirements and applies it", async ({ page }) => {
  test.setTimeout(10 * 60_000);
  const shop = sharedInstance("shop");
  await page.goto(`${shop.path}/settings`);
  const { section, form, editor } = file(page, "requirements");
  // Beside it, the attached repository's own requirements.txt, read-only.
  await expect(section.getByRole("group", { name: /^requirements\.txt of .*sample_addons/ })).toContainText("tabulate==0.9.0");

  await typeOwnLines(page, editor, "# For the reports\ntabulate==0.9.0");
  await reviewAndApply(page, form, "tabulate==0.9.0");
  await appliedIn(section, editor);
  await expect(editor).toContainText("tabulate==0.9.0");
});

test("a developer reads odoo.conf with smtp_password masked, and gets no button that changes it", async ({
  page,
  browser,
}) => {
  const shop = sharedInstance("shop");
  await page.goto(shop.path);
  const teamId = shop.path.split("/")[2];
  const developer = await newDeveloper(page, browser, teamId, { name: "Sam Settings", email: "sam@example.com" });
  const devPage = await developer.newPage();
  await devPage.goto(shop.path);
  await instanceTab(devPage, "Settings").click();
  const conf = file(devPage, "odoo-conf");
  await expect(conf.editor).toContainText("smtp_password = ********");
  await expect(conf.editor).not.toContainText("e2e-not-a-secret");
  await expect(conf.editor).toHaveAttribute("aria-readonly", "true");
  // At most a notice's View log and Dismiss, which only read or hide.
  const changing = /^(Review changes|Apply and restart|Restore this version|History|Cancel|Back)$/;
  for (const kind of ["odoo-conf", "requirements"] as const) {
    await expect(file(devPage, kind).form.getByRole("button", { name: changing })).toHaveCount(0);
    await expect(file(devPage, kind).form.locator("[data-form-footer]")).toHaveCount(0);
  }
  await developer.close();
});

test("typing over, deleting or splitting a locked line is impossible, and says why", async ({ page }) => {
  const shop = sharedInstance("shop");
  await page.goto(`${shop.path}/settings`);
  const { form, editor } = file(page, "odoo-conf");
  const line = editor.locator(".cm-line").filter({ hasText: /^db_name = / });
  await expect(line).toHaveText(`db_name = zill_${shop.id}`);
  await line.click();
  await page.keyboard.type("x");
  await expect(page.locator(".cm-tooltip").filter({ hasText: "Locked" })).toBeVisible();
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Delete");
  await page.keyboard.press("Enter");
  await expect(line).toHaveText(`db_name = zill_${shop.id}`);
  await expect(form.getByText("Unsaved changes")).toHaveCount(0);
  await expect(form.getByRole("button", { name: "Review changes" })).toHaveCount(0);
});
