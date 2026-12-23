import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { components } from "@/lib/api/schema";
import type { BackupGroup } from "@/lib/backups";
import { domainOf, NewInstanceForm } from "./new-instance";

const { get, post, router } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), router: { push: vi.fn() } }));
vi.mock("@/lib/api/client", () => ({ api: { GET: get, POST: post } }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const breadcrumb = [{ label: "Ops", href: "/teams/t1" }, { label: "Instances" }, { label: "New instance" }];
const servers = [
  { id: "s1", name: "web-1", kind: "ssh" as const },
  { id: "s2", name: "web-2", kind: "ssh" as const },
];

function renderForm(baseDomain: string | null = "zill.test") {
  render(<NewInstanceForm teamId="t1" breadcrumb={breadcrumb} servers={servers} baseDomain={baseDomain} />);
}

const sections = () => Array.from(document.querySelectorAll("[data-form-section]")).map((s) => s.getAttribute("aria-label"));

test("four sections, Start from, Instance, Production and Database, then Create instance", () => {
  renderForm();
  expect(sections()).toEqual(["Start from", "Instance", "Production", "Database"]);
  // A new database by default; without a successful backup, A backup can't be chosen.
  expect(screen.getByRole("radio", { name: /^A new database/ }).getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole("radio", { name: /^A backup/ }).hasAttribute("data-disabled")).toBe(true);
  expect(screen.getByText("The team has no successful backup yet.")).toBeDefined();
  expect(screen.getByRole("combobox", { name: "Server" }).textContent).toBe("web-1web-2");
  expect(screen.getByRole("combobox", { name: "Language" })).toHaveProperty("value", "en_US");
  expect(screen.getByRole("combobox", { name: "Country" })).toHaveProperty("value", "");
  expect(screen.getByRole("switch", { name: "Production" }).getAttribute("aria-checked")).toBe("false");
  expect(screen.getByRole("checkbox", { name: "Demo data" }).getAttribute("aria-checked")).toBe("false");
  const domainField = screen.getByRole("textbox", { name: "Domain" }).closest("[data-slot=field]")!;
  expect(domainField.textContent).toContain("Filled from the name, as <name>.zill.test. Change it to use another domain.");
  // Domain shows the host name: no line of its own under Name.
  expect(screen.queryByText(/Host name/)).toBeNull();
  expect(screen.getAllByRole("button").map((button) => button.textContent).slice(-2)).toEqual([
    "Cancel",
    "Create instance",
  ]);
});

test("Domain follows the name as it is typed; once edited it stops; emptied, it follows again", () => {
  renderForm();
  const name = screen.getByRole("textbox", { name: "Name" });
  const domain = screen.getByRole("textbox", { name: "Domain" });
  expect(domain).toHaveProperty("value", "");
  fireEvent.change(name, { target: { value: "s" } });
  expect(domain).toHaveProperty("value", "s.zill.test");
  fireEvent.change(name, { target: { value: "shop" } });
  expect(domain).toHaveProperty("value", "shop.zill.test");

  // Edited: it keeps what was typed, whatever the name becomes.
  fireEvent.change(domain, { target: { value: "erp.example.com" } });
  fireEvent.change(name, { target: { value: "shop-2" } });
  expect(domain).toHaveProperty("value", "erp.example.com");

  // Emptied: it stays empty while someone types in it, showing what it follows, then follows the name again.
  fireEvent.change(domain, { target: { value: "" } });
  expect(domain).toHaveProperty("value", "");
  expect(domain.getAttribute("placeholder")).toBe("shop-2.zill.test");
  fireEvent.change(name, { target: { value: "shop-3" } });
  expect(domain).toHaveProperty("value", "shop-3.zill.test");

  expect(domainOf(" shop ", "zill.test")).toBe("shop.zill.test");
  expect(domainOf("", "zill.test")).toBe("");
  expect(domainOf("shop", null)).toBe("");
});

test("the form counts as changed once a name is typed, and no longer once it is erased", () => {
  renderForm();
  const name = screen.getByRole("textbox", { name: "Name" });
  const create = screen.getByRole("button", { name: "Create instance" });
  expect(create).toHaveProperty("disabled", true);
  fireEvent.change(name, { target: { value: "s" } });
  expect(create).toHaveProperty("disabled", false);
  expect(screen.getByText("Unsaved changes")).toBeDefined();
  // Domain followed it back to empty: nothing differs from the start.
  fireEvent.change(name, { target: { value: "" } });
  expect(screen.getByRole("textbox", { name: "Domain" })).toHaveProperty("value", "");
  expect(create).toHaveProperty("disabled", true);
  expect(screen.queryByText("Unsaved changes")).toBeNull();
});

test("Create instance sends no domain while Domain holds what the name gives, and the one typed otherwise", async () => {
  post.mockResolvedValue({ error: { statusCode: 400, message: ["stop here"] }, response: { ok: false, status: 400 } });
  renderForm();
  const name = screen.getByRole("textbox", { name: "Name" });
  const domain = screen.getByRole("textbox", { name: "Domain" });
  const create = screen.getByRole("button", { name: "Create instance" });
  const sent = () => post.mock.lastCall![1].body.domain;

  fireEvent.change(name, { target: { value: "shop" } });
  await act(async () => fireEvent.click(create));
  expect(sent()).toBeUndefined();

  fireEvent.change(domain, { target: { value: " erp.example.com " } });
  await act(async () => fireEvent.click(create));
  expect(sent()).toBe("erp.example.com");

  // Typed back to what the name gives: the API's default again, so none is sent.
  fireEvent.change(domain, { target: { value: "shop.zill.test" } });
  await act(async () => fireEvent.click(create));
  expect(sent()).toBeUndefined();
});

test("Create instance sends the form, then shows the admin login once; Continue opens the instance", async () => {
  post.mockResolvedValue({
    data: { instance: { id: "k3x9m2pa", name: "shop" }, update: { id: "u1" }, adminPassword: "s3cret-Pa55word" },
    response: { ok: true, status: 201 },
  });
  renderForm();
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "shop" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Odoo version" }), { target: { value: "17.0" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Country" }), { target: { value: "BE" } });
  fireEvent.click(screen.getByRole("switch", { name: "Production" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Demo data" }));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Create instance" })));

  expect(post).toHaveBeenCalledWith("/teams/{teamId}/instances", {
    params: { path: { teamId: "t1" } },
    body: {
      name: "shop",
      serverId: "s1",
      odooVersion: "17.0",
      domain: undefined,
      production: true,
      language: "en_US",
      country: "BE",
      demo: true,
    },
  });
  const dialog = await screen.findByRole("alertdialog", { name: "Admin login for shop" });
  expect(dialog.textContent).toContain("only time it is shown");
  expect(screen.getByRole("textbox", { name: "Password" })).toHaveProperty("value", "s3cret-Pa55word");
  expect(router.push).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(router.push).toHaveBeenCalledWith("/teams/t1/instances/k3x9m2pa");

  // Back must show neither the password, shown once, nor a form for shop, which exists.
  await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  expect(screen.getByRole("textbox", { name: "Name" })).toHaveProperty("value", "");
  expect(screen.getByRole("textbox", { name: "Domain" })).toHaveProperty("value", "");
  expect(screen.getByRole("combobox", { name: "Country" })).toHaveProperty("value", "");
  expect(screen.getByRole("switch", { name: "Production" }).getAttribute("aria-checked")).toBe("false");
  expect(screen.getByRole("checkbox", { name: "Demo data" }).getAttribute("aria-checked")).toBe("false");
});

test("a 400 puts each message under its field; a 409 about the name goes under Name", async () => {
  post.mockResolvedValueOnce({
    error: {
      statusCode: 400,
      message: [
        "name must be 2 to 32 lowercase letters, digits and -, starting with a letter and not ending with -",
        "domain must be a lower-case host name, such as shop.example.com",
      ],
    },
    response: { ok: false, status: 400 },
  });
  renderForm();
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "shop" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Domain" }), { target: { value: "x" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Create instance" })));

  const name = screen.getByRole("textbox", { name: "Name" });
  await waitFor(() => expect(name.getAttribute("aria-invalid")).toBe("true"));
  expect(document.getElementById(name.getAttribute("aria-describedby")!.split(" ").at(-1)!)!.textContent).toMatch(
    /^name must be 2 to 32/,
  );
  expect(screen.getByRole("textbox", { name: "Domain" }).getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByText("domain must be a lower-case host name, such as shop.example.com")).toBeDefined();

  post.mockResolvedValueOnce({
    error: { statusCode: 409, message: "This team already has an instance with that name" },
    response: { ok: false, status: 409 },
  });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Create instance" })));
  await screen.findByText("This team already has an instance with that name");
  expect(screen.queryByText(/domain must be/)).toBeNull();
});

test("without a base domain, Domain is required, its hint asks for one, and the name fills nothing", () => {
  renderForm(null);
  const domain = screen.getByRole("textbox", { name: "Domain" });
  expect(domain).toHaveProperty("required", true);
  expect(screen.getByText(/^Enter a domain: this team has no base domain\./)).toBeDefined();
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "shop" } });
  expect(domain).toHaveProperty("value", "");
  expect(domain.getAttribute("placeholder")).toBe("shop.example.com");
});

// A new instance from a backup (decision 0015).

const groups: BackupGroup[] = [
  {
    key: "k3x9m2pa",
    label: "shop",
    backups: [
      { id: "b2", label: "Dec 21, 2026, 10:00 AM UTC — Odoo 17.0, database only", filestore: false },
      { id: "b1", label: "Dec 20, 2026, 10:00 AM UTC — Odoo 17.0", filestore: true },
    ],
  },
  { key: "removed:old-shop", label: "old-shop (removed)", backups: [{ id: "b0", label: "Dec 1, 2026, 10:00 AM UTC", filestore: true }] },
];

test("the volume's size is asked for on the cluster only, for a new database and for one from a backup", async () => {
  get.mockResolvedValue({ data: undefined, response: { ok: false, status: 404 } });
  post.mockResolvedValue({ error: { statusCode: 409, message: "k8s is not ready" }, response: { ok: false, status: 409 } });
  const cluster = { id: "k1", name: "k8s", kind: "cluster" as const };
  const { rerender } = render(
    <NewInstanceForm teamId="t1" breadcrumb={breadcrumb} servers={[...servers, cluster]} baseDomain="zill.test" backups={groups} />,
  );
  const server = () => screen.getByRole("combobox", { name: "Server" });
  const volume = () => screen.queryByRole("spinbutton", { name: "Volume size, in GB" });
  expect(volume()).toBeNull();
  fireEvent.change(server(), { target: { value: "k1" } });
  expect(volume()).toHaveProperty("value", "10");
  expect(volume()!.closest("[data-slot=field]")!.textContent).toContain("It can't be changed later.");
  expect(screen.getByText(/a backup runs daily.*Off: it can't send any mail/)).toBeDefined();

  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "shop" } });
  fireEvent.change(volume()!, { target: { value: "25" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Create instance" })));
  expect(post.mock.lastCall![1].body).toMatchObject({ serverId: "k1", volumeGb: 25 });
  expect(server().getAttribute("aria-invalid")).toBe("true");

  await act(async () => fireEvent.click(screen.getByRole("radio", { name: /^A backup/ })));
  expect(server()).toHaveProperty("value", "k1");
  expect(volume()).toHaveProperty("value", "25");
  expect(document.body.textContent).not.toMatch(/its mail is caught/);
  fireEvent.change(server(), { target: { value: "s1" } });
  expect(volume()).toBeNull();
  expect(screen.getByText(/A backup made in the cluster needs Postgres 18/)).toBeDefined();

  rerender(
    <NewInstanceForm key="only" teamId="t1" breadcrumb={breadcrumb} servers={[cluster]} baseDomain="zill.test" backups={groups} backupId="b1" />,
  );
  expect(screen.getByRole("radio", { name: /^A backup/ }).getAttribute("aria-checked")).toBe("true");
  expect(volume()).toHaveProperty("value", "10");
});

type Preview = components["schemas"]["BackupInstanceDto"];
const addons = { name: "acme/addons", url: "git@github.com:acme/addons.git", kind: "addons" as const, branch: "main" };
const preview = (fields: Partial<Preview> = {}) => ({
  data: {
    backupId: "b1",
    odooVersion: "17.0",
    filestore: true,
    recorded: true,
    repositories: [{ ...addons, commit: "c0ffee1234567890", missing: false }],
    settings: true,
    ...fields,
  } satisfies Preview,
  response: { ok: true, status: 200 },
});

function renderFromBackup(backupId?: string) {
  render(
    <NewInstanceForm
      teamId="t1"
      breadcrumb={breadcrumb}
      servers={servers}
      baseDomain="zill.test"
      backups={groups}
      backupId={backupId}
    />,
  );
}

test("A backup: the team's backups grouped by instance, removed ones marked, and what the chosen one brings", async () => {
  get.mockResolvedValue(preview({ backupId: "b2", filestore: false }));
  renderFromBackup();
  expect(screen.queryByRole("combobox", { name: "Backup" })).toBeNull();
  await act(async () => fireEvent.click(screen.getByRole("radio", { name: /^A backup/ })));

  const picker = screen.getByRole("combobox", { name: "Backup" }) as HTMLSelectElement;
  expect(Array.from(picker.querySelectorAll("optgroup")).map((group) => group.label)).toEqual(["shop", "old-shop (removed)"]);
  expect(Array.from(picker.options).map((option) => option.textContent)).toEqual([
    "Dec 21, 2026, 10:00 AM UTC — Odoo 17.0, database only",
    "Dec 20, 2026, 10:00 AM UTC — Odoo 17.0",
    "Dec 1, 2026, 10:00 AM UTC",
  ]);
  // The newest is chosen; its preview is asked for.
  expect(picker.value).toBe("b2");
  expect(get).toHaveBeenCalledWith("/teams/{teamId}/backups/{backupId}/instance", {
    params: { path: { teamId: "t1", backupId: "b2" } },
  });
  const brings = await screen.findByRole("list", { name: "What it brings" });
  expect(brings.textContent).toContain("Odoo 17.0, which the new instance runs.");
  expect(brings.textContent).toContain("Database onlyThe new instance starts with an empty filestore, so attachments will be missing.");
  expect(brings.textContent).toContain("Its odoo.conf lines and requirements.txt.");
  expect(screen.getByRole("list", { name: "Repositories" }).textContent).toBe("acme/addonsmain at c0ffee1");

  // Its version is shown, not chosen; the database is the backup's, so no Database section.
  const version = screen.getByRole("textbox", { name: "Odoo version" });
  expect(version).toHaveProperty("readOnly", true);
  expect(version).toHaveProperty("value", "17.0");
  expect(screen.queryByRole("combobox", { name: "Odoo version" })).toBeNull();
  expect(sections()).toEqual(["Start from", "Instance", "Production"]);
  expect(screen.queryByRole("checkbox", { name: "Demo data" })).toBeNull();
  // Production stays, with what it means for a copy.
  const production = screen.getByRole("switch", { name: "Production" });
  const hints = production.getAttribute("aria-describedby")!.split(" ").map((hint) => document.getElementById(hint)!.textContent);
  expect(hints[1]).toMatch(/^From a backup, off: Odoo neutralizes the copy, .+ and its mail is caught\. On: its database stays/);

  // Another backup: its preview.
  get.mockResolvedValue(preview());
  await act(async () => fireEvent.change(picker, { target: { value: "b1" } }));
  await waitFor(() => expect(screen.getByRole("list", { name: "What it brings" }).textContent).toContain("Its database and filestore."));
});

test("New instance from this backup… opens the form with it chosen; a missing repository is marked and left out", async () => {
  get.mockResolvedValue(
    preview({
      repositories: [
        { ...addons, commit: "c0ffee1234567890", missing: false },
        { name: "acme/gone", url: "git@github.com:acme/gone.git", kind: "addons", branch: "17.0", commit: "", missing: true },
      ],
    }),
  );
  renderFromBackup("b1");
  expect(screen.getByRole("radio", { name: /^A backup/ }).getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole("combobox", { name: "Backup" })).toHaveProperty("value", "b1");
  const repositories = await screen.findByRole("list", { name: "Repositories" });
  const [kept, gone] = Array.from(repositories.querySelectorAll("li"));
  expect(kept.hasAttribute("data-missing")).toBe(false);
  expect(gone.getAttribute("data-missing")).toBe("true");
  // Said in words, not by color alone.
  expect(gone.textContent).toBe(
    "acme/gone17.0, at its headMissingNo repository of the team has this URL any more: it is left out. Attach it afterwards.",
  );
  // Chosen already: nothing changed until a name is typed.
  expect(screen.getByRole("button", { name: "Create instance" })).toHaveProperty("disabled", true);
});

test("an old backup whose instance is removed asks for the Odoo version, and sends it", async () => {
  get.mockResolvedValue(preview({ backupId: "b0", odooVersion: null, recorded: false, repositories: [], settings: false }));
  post.mockResolvedValue({ error: { statusCode: 400, message: ["stop here"] }, response: { ok: false, status: 400 } });
  renderFromBackup("b0");
  const brings = await screen.findByRole("list", { name: "What it brings" });
  expect(brings.textContent).toContain("No Odoo version recorded: pick the one it ran, under Instance.");
  expect(brings.textContent).toContain("its instance is removed: it starts with no repositories");
  expect(screen.queryByRole("list", { name: "Repositories" })).toBeNull();

  const version = screen.getByRole("combobox", { name: "Odoo version" });
  expect(version).toHaveProperty("required", true);
  expect(version).toHaveProperty("value", "");
  fireEvent.change(version, { target: { value: "16.0" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "old-shop" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Create instance" })));
  expect(post.mock.lastCall![1].body).toEqual({
    name: "old-shop",
    serverId: "s1",
    domain: undefined,
    production: false,
    backupId: "b0",
    odooVersion: "16.0",
  });
});

test("Create instance from a backup sends no language, country or demo; then no admin password, but what was left out", async () => {
  get.mockResolvedValue(preview());
  post.mockResolvedValue({
    data: {
      instance: { id: "p9q8r7s6", name: "shop-copy" },
      update: { id: "u2", database: "restore", backupId: "b1" },
      adminPassword: null,
      missingRepositories: [
        { name: "acme/gone", url: "git@github.com:acme/gone.git", kind: "addons", branch: "17.0", commit: "abc1234def", missing: true },
      ],
    },
    response: { ok: true, status: 201 },
  });
  renderFromBackup("b1");
  await screen.findByRole("list", { name: "What it brings" });
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "shop-copy" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Server" }), { target: { value: "s2" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Create instance" })));

  expect(post).toHaveBeenCalledWith("/teams/{teamId}/instances", {
    params: { path: { teamId: "t1" } },
    body: { name: "shop-copy", serverId: "s2", domain: undefined, production: false, backupId: "b1", odooVersion: undefined },
  });
  const sent = post.mock.lastCall![1].body;
  expect(Object.keys(sent).filter((key) => sent[key] !== undefined)).toEqual(["name", "serverId", "production", "backupId"]);

  const dialog = await screen.findByRole("alertdialog", { name: "shop-copy starts from the backup" });
  expect(dialog.textContent).toContain("Its users and passwords are the backup's, so Zillsh made no admin password");
  expect(screen.queryByRole("textbox", { name: "Password" })).toBeNull();
  expect(screen.getByRole("list", { name: "Left out" }).textContent).toBe("acme/gone 17.0 at abc1234");
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(router.push).toHaveBeenCalledWith("/teams/t1/instances/p9q8r7s6");
});

test("Create instance waits for the backup's preview, and a refusal about the backup shows under it", async () => {
  let answer: (value: unknown) => void = () => {};
  get.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  renderFromBackup("b1");
  expect(screen.getByRole("status").textContent).toBe("Reading the backup…");
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "shop-copy" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Create instance" })));
  expect(post).not.toHaveBeenCalled();
  expect(screen.getByText("Wait until Zillsh has read the backup.")).toBeDefined();

  await act(async () => answer(preview()));
  post.mockResolvedValue({
    error: { statusCode: 409, message: "That backup isn't finished" },
    response: { ok: false, status: 409 },
  });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Create instance" })));
  const picker = screen.getByRole("combobox", { name: "Backup" });
  await waitFor(() => expect(picker.getAttribute("aria-invalid")).toBe("true"));
  expect(screen.getByText("That backup isn't finished")).toBeDefined();
});
