import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { CommandsProvider, useCurrentPageActions } from "@/components/kit/commands";
import type { components } from "@/lib/api/schema";
import type { FinalBackupStorage } from "@/lib/storages";
import { InstanceRecord, instanceTabs } from "./instance-record";
import { inTheCluster, onServer } from "@/lib/supports.fixture";

const { get, post, del, push, refresh } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  del: vi.fn(),
  push: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("@/lib/api/client", () => ({ api: { GET: get, POST: post, PATCH: vi.fn(), DELETE: del } }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh }),
  usePathname: () => "/teams/t1/instances/k3x9m2pa",
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const base = "/teams/t1/instances/k3x9m2pa";

const instance: components["schemas"]["InstanceDetailDto"] = {
  id: "k3x9m2pa",
  name: "shop",
  status: "running",
  production: false,
  edition: "community",
  serverId: "s1",
  serverName: "web-1",
  odooVersion: "17.0",
  domain: null,
  hostname: "shop.zill.test",
  url: "http://shop.zill.test",
  memoryUsed: null,
  memoryLimit: 2147483648,
  cpuPercent: null,
  lastBackup: null,
  firstRepository: null,
  createdAt: "2026-12-10T10:00:00Z",
  language: "en_US",
  country: "",
  demo: false,
  pythonVersion: "3.10",
  database: "zill_k3x9m2pa",
  backupStorageId: null,
  managedConf: null,
  loginLinks: { available: true, code: null, reason: null },
  supports: onServer,
  metricsAvailable: true,
  volumeGb: null,
  currentUpdate: null,
  latestUpdate: null,
};

const labels = (production: boolean, role: "owner" | "admin" | "developer") =>
  instanceTabs(base, production, role, onServer).map((tab) => tab.label);

const all = [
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
];

test.each([
  [false, "owner", all],
  [false, "developer", all],
  [true, "owner", all.filter((tab) => tab !== "Mail")],
  [true, "admin", all.filter((tab) => tab !== "Mail")],
  [true, "developer", all.filter((tab) => tab !== "Mail" && tab !== "Shell")],
] as const)("production %s, %s: the tabs %j, Overview first, Settings last", (production, role, expected) => {
  expect(labels(production, role)).toEqual(expected);
});

test("each tab is its own URL under the instance", () => {
  expect(instanceTabs(base, false, "owner", onServer).map((tab) => tab.href)).toEqual([
    base,
    `${base}/repositories`,
    `${base}/history`,
    `${base}/logs`,
    `${base}/mail`,
    `${base}/shell`,
    `${base}/metrics`,
    `${base}/backups`,
    `${base}/domains`,
    `${base}/database`,
    `${base}/settings`,
  ]);
  // An update's own page keeps its address, under History.
  expect(instanceTabs(base, false, "owner", onServer).find((tab) => tab.label === "History")?.also).toEqual([`${base}/updates`]);
});

async function openMenu() {
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "More actions" })));
  return Array.from(screen.getByRole("menu").querySelectorAll('[role="menuitem"], [role="separator"]')).map(
    (node) => (node.getAttribute("role") === "separator" ? "---" : node.textContent),
  );
}

function renderRecord(
  role: "owner" | "admin" | "developer",
  overrides: Partial<typeof instance> = {},
  backupStorage: FinalBackupStorage = null,
) {
  render(
    <InstanceRecord teamId="t1" role={role} instance={{ ...instance, ...overrides }} backupStorage={backupStorage}>
      <p>The tab</p>
    </InstanceRecord>,
  );
}

test("the page header: crumbs without the team, the name with its pills, Update now, Open Odoo and the menu, its properties and tabs", async () => {
  renderRecord("owner", { production: true, edition: "enterprise" });

  const header = document.querySelector("[data-page-header]") as HTMLElement;
  expect(document.querySelectorAll("[data-page-header]")).toHaveLength(1);
  expect(within(header).getByRole("navigation", { name: "Breadcrumb" }).textContent).toBe("Instances/shop");
  expect(within(header).getByRole("link", { name: "Instances" }).getAttribute("href")).toBe("/teams/t1/instances");
  // One heading for the page: the name; the crumb is not a second one.
  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  expect(within(header).getByRole("heading", { level: 1, name: "shop" }).className).toContain("text-title");
  for (const word of ["Production", "Enterprise", "Running"]) expect(within(header).getByText(word)).toBeDefined();
  expect(within(header).getByRole("link", { name: "http://shop.zill.test" })).toBeDefined();
  expect(within(header).getByRole("link", { name: "web-1" }).getAttribute("href")).toBe("/teams/t1/servers/s1");
  expect(within(header).getByText("Odoo 17.0")).toBeDefined();
  expect(header.textContent).not.toContain("·");
  expect(within(header).getByRole("navigation", { name: "Sections" })).toBeDefined();

  const actions = Array.from(header.querySelectorAll("[data-page-actions] > *")).map(
    (node) => node.getAttribute("aria-label") ?? node.textContent,
  );
  expect(actions).toEqual(["Update now", "Log in as…", "Open Odoo", "More actions"]);
  expect(header.querySelector("[data-primary-action]")?.getAttribute("href")).toBe("http://shop.zill.test");
  expect(screen.getByText("The tab")).toBeDefined();

  // On production: no copy into it; an owner may remove it.
  expect(await openMenu()).toEqual(["Restart", "Stop…", "Back up now…", "---", "Remove instance…"]);
  expect(screen.getByRole("menuitem", { name: "Remove instance…" }).hasAttribute("data-destructive")).toBe(true);
});

test("in the cluster: only the tabs and actions it supports, and its removal keeps nothing but backups", async () => {
  post.mockResolvedValue({ data: {}, response: { ok: true, status: 202 } });
  const cluster = { supports: inTheCluster, volumeGb: 10 };
  renderRecord("owner", { ...cluster, ...withDatabase, production: true }, ready);
  const sections = screen.getByRole("navigation", { name: "Sections" });
  expect(within(sections).getAllByRole("link").map((tab) => tab.textContent)).toEqual([
    "Overview",
    "Repositories",
    "History",
    "Logs",
    "Shell",
    "Metrics",
    "Backups",
    "Domains",
    "Database",
    "Settings",
  ]);
  expect(screen.getByRole("button", { name: "Log in as…" })).toBeDefined();
  expect(await openMenu()).toEqual(["Restart", "Stop…", "Back up now…", "---", "Remove instance…"]);
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Remove instance…" })));
  const dialog = screen.getByRole("alertdialog", { name: "Remove shop?" });
  expect(within(dialog).getAllByRole("checkbox").map(checked)).toEqual([true, false]);
  expect(dialog.textContent).toContain("and its database and filestore with them. Only a backup brings them back.");
  expect(dialog.textContent).not.toMatch(/keep|kept/i);
  expect(within(dialog).getByRole("button", { name: "Back up and remove shop" })).toBeDefined();
  cleanup();

  // Off production, its caught mail and a copy into it too. A tab it doesn't support is absent.
  get.mockReturnValue(new Promise(() => {}));
  renderRecord("owner", { ...cluster, supports: { ...inTheCluster, metrics: false } });
  expect(screen.getByRole("link", { name: "Mail" })).toBeDefined();
  expect(screen.queryByRole("link", { name: "Metrics" })).toBeNull();
  expect(await openMenu()).toEqual(["Restart", "Stop…", "Copy database from…", "Back up now…", "---", "Remove instance…"]);
});

test("off production the menu offers Restart and Stop…, then Copy database from…, and Remove last", async () => {
  renderRecord("admin");
  expect(within(document.querySelector("[data-page-header]") as HTMLElement).getByText("Community")).toBeDefined();
  expect(await openMenu()).toEqual(["Restart", "Stop…", "Copy database from…", "Back up now…", "---", "Remove instance…"]);
});

test("an admin on production can't remove it; a developer gets Open Odoo only", async () => {
  renderRecord("admin", { production: true });
  expect(await openMenu()).toEqual(["Restart", "Stop…", "Back up now…"]);
  cleanup();

  renderRecord("developer");
  expect(screen.queryByRole("button", { name: "Update now" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Log in as…" })).toBeNull();
  expect(screen.getByRole("link", { name: "Open Odoo" })).toBeDefined();
  expect(screen.queryByRole("button", { name: "More actions" })).toBeNull();
});

test("Log in as…, for owners and admins: it opens the dialog, which reads the users", async () => {
  get.mockReturnValue(new Promise(() => {}));
  renderRecord("admin", { production: true });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Log in as…" })));
  const dialog = screen.getByRole("dialog", { name: "Log in to shop as…" });
  expect(within(dialog).getByRole("status").textContent).toBe("Reading the users…");
  expect(get).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/odoo-users", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } },
  });
});

test("Log in as… is disabled with the API's reason until the instance can make a link", () => {
  renderRecord("owner", {
    loginLinks: { available: false, code: "not_ready", reason: "Available after the instance's next deploy or restart" },
  });
  const logIn = screen.getByRole("button", { name: "Log in as…" });
  expect(logIn.getAttribute("aria-disabled")).toBe("true");
  expect(document.getElementById(logIn.getAttribute("aria-describedby")!)!.textContent).toBe(
    "Available after the instance's next deploy or restart",
  );
  fireEvent.click(logIn);
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(get).not.toHaveBeenCalled();
});

test("Log in as… in a cluster whose file locks fail: there, disabled, with the API's reason", () => {
  const reason = "Login links are off: file locks don't work on the storage of k8s, so a link could work twice.";
  renderRecord("owner", {
    supports: { ...inTheCluster, loginLinks: false },
    loginLinks: { available: false, code: null, reason },
  });
  const logIn = screen.getByRole("button", { name: "Log in as…" });
  expect(logIn.getAttribute("aria-disabled")).toBe("true");
  expect(document.getElementById(logIn.getAttribute("aria-describedby")!)!.textContent).toBe(reason);
});

/** Opens Back up now…'s dialog from the record's menu. */
async function openBackUpNow() {
  await openMenu();
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Back up now…" })));
  return screen.getByRole("dialog", { name: "Back up shop now" });
}

test("Back up now… asks: with filestore, the default, or database only, each saying what it holds", async () => {
  renderRecord("owner", {}, { name: "Backups", ready: true });
  const dialog = await openBackUpNow();
  expect(dialog.textContent).toContain("To Backups.");
  expect(within(dialog).getByRole("radiogroup", { name: "Contents" })).toBeDefined();
  const full = within(dialog).getByRole("radio", { name: /^With filestore/ });
  const database = within(dialog).getByRole("radio", { name: /^Database only/ });
  expect(full.getAttribute("aria-checked")).toBe("true");
  expect(database.getAttribute("aria-checked")).toBe("false");
  // In Odoo's terms: the zip includes the filestore; pg_dump's custom format doesn't.
  expect(dialog.textContent).toContain("Downloads as Odoo's zip, which includes the filestore.");
  expect(dialog.textContent).toContain("Downloads in pg_dump's custom format.");
  expect(dialog.textContent).toContain("Restored, an instance keeps its own filestore.");
  expect(post).not.toHaveBeenCalled();
});

test("Back up now… queues a backup with its filestore and says so", async () => {
  post.mockResolvedValue({ data: { id: "bk1", filestore: true }, response: { ok: true, status: 202 } });
  renderRecord("owner");
  const dialog = await openBackUpNow();
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Back up now" })));
  expect(post).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/backups", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } },
    body: { filestore: true },
  });
  expect((await screen.findByRole("status")).textContent).toBe("A backup of shop is queued.");
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  expect(refresh).toHaveBeenCalled();
});

test("Back up now… of the database only sends filestore false; a refusal stays in the dialog", async () => {
  post
    .mockResolvedValueOnce({
      error: { statusCode: 409, message: "The instance's backup storage isn't ready" },
      response: { ok: false, status: 409 },
    })
    .mockResolvedValueOnce({ data: { id: "bk2", filestore: false }, response: { ok: true, status: 202 } });
  renderRecord("admin");
  const dialog = await openBackUpNow();
  fireEvent.click(within(dialog).getByRole("radio", { name: /^Database only/ }));
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Back up now" })));
  expect(post.mock.lastCall![1].body).toEqual({ filestore: false });
  expect((await within(dialog).findByRole("alert")).textContent).toBe("The instance's backup storage isn't ready");

  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Back up now" })));
  expect((await screen.findByRole("status")).textContent).toBe("A database-only backup of shop is queued.");
});

const restartCall = [
  "/teams/{teamId}/instances/{instanceId}/restart",
  { params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } } },
] as const;

test("Restart off production queues it at once and says so; a 409 shows its message", async () => {
  post.mockResolvedValue({ data: { runId: "r9" }, response: { ok: true, status: 202 } });
  renderRecord("admin");
  await openMenu();
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Restart" })));
  expect(post).toHaveBeenCalledWith(...restartCall);
  expect(screen.queryByRole("alertdialog")).toBeNull();
  expect((await screen.findByRole("status")).textContent).toBe("A restart of shop is queued.");
  expect(refresh).toHaveBeenCalled();
  cleanup();

  post.mockResolvedValue({
    error: { statusCode: 409, code: "busy", message: "Something is running on this instance: restart it once that finishes" },
    response: { ok: false, status: 409 },
  });
  renderRecord("admin");
  await openMenu();
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Restart" })));
  expect((await screen.findByRole("alert")).textContent).toBe(
    "Something is running on this instance: restart it once that finishes",
  );
  expect(screen.queryByRole("status")).toBeNull();
});

test("Restart on production asks first", async () => {
  post.mockResolvedValue({ data: { runId: "r9" }, response: { ok: true, status: 202 } });
  renderRecord("owner", { production: true });
  await openMenu();
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Restart" })));
  expect(post).not.toHaveBeenCalled();
  const confirm = await screen.findByRole("alertdialog", { name: "Restart shop?" });
  expect(confirm.textContent).toContain("shop is production");
  await act(async () => fireEvent.click(within(confirm).getByRole("button", { name: "Restart" })));
  expect(post).toHaveBeenCalledWith(...restartCall);
  expect((await screen.findByRole("status")).textContent).toBe("A restart of shop is queued.");
});

test("Update now opens its dialog; it queues the update and opens its page", async () => {
  post.mockResolvedValue({ data: { update: { id: "u1" } }, response: { ok: true, status: 202 } });
  renderRecord("owner");
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Update now" })));
  const dialog = screen.getByRole("dialog", { name: "Update shop now" });
  expect(dialog.textContent).toContain("restarts Odoo");
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Update now" })));
  expect(post).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/updates", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } },
    body: { upgrade: "none" },
  });
  await vi.waitFor(() => expect(push).toHaveBeenCalledWith(`${base}/updates/u1`));
});

test("Update now after a failed creation shows the new admin password first", async () => {
  post.mockResolvedValue({ data: { update: { id: "u2" }, adminPassword: "n3w-Pa55" }, response: { ok: true, status: 202 } });
  renderRecord("owner", { status: "failed" });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Update now" })));
  await act(async () =>
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Update now" })),
  );
  const shown = await screen.findByRole("alertdialog", { name: "Admin login for shop" });
  expect(within(shown).getByRole("textbox", { name: "Password" })).toHaveProperty("value", "n3w-Pa55");
  expect(push).not.toHaveBeenCalled();
  fireEvent.click(within(shown).getByRole("button", { name: "Continue" }));
  expect(push).toHaveBeenCalledWith(`${base}/updates/u2`);
});

test("Copy database from… lists the instances on the same server and version, and names what gets replaced", async () => {
  const other = (id: string, name: string, serverId: string, odooVersion: string) => ({
    ...instance,
    id,
    name,
    serverId,
    odooVersion,
    hostname: `${name}.zill.test`,
  });
  get.mockResolvedValue({
    data: [
      other("k3x9m2pa", "shop", "s1", "17.0"),
      other("p1p1p1p1", "prod", "s1", "17.0"),
      other("v1v1v1v1", "old", "s1", "16.0"),
      other("w2w2w2w2", "elsewhere", "s2", "17.0"),
    ],
    response: { ok: true, status: 200 },
  });
  post.mockResolvedValue({ data: { update: { id: "u3" } }, response: { ok: true, status: 202 } });
  renderRecord("owner");
  await openMenu();
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Copy database from…" })));

  const dialog = await screen.findByRole("dialog", { name: "Copy a database into shop" });
  const from = await within(dialog).findByRole("combobox", { name: "Copy from" });
  expect(within(from).getAllByRole("option").map((option) => option.textContent)).toEqual(["prod (prod.zill.test)"]);
  expect(within(dialog).getByRole("radio", { name: /Upgrade all modules/ }).getAttribute("aria-checked")).toBe("true");
  expect(within(dialog).getByText("shop's database and files are replaced")).toBeDefined();

  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Replace shop's database" })));
  expect(post).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/copy", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } },
    body: { fromInstanceId: "p1p1p1p1", upgrade: "all" },
  });
  await vi.waitFor(() => expect(push).toHaveBeenCalledWith(`${base}/updates/u3`));
});

const removalCall = (body: object) => [
  "/teams/{teamId}/instances/{instanceId}",
  { params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } }, body },
];
const none = { keepDatabase: false, keepFilestore: false, finalBackup: false, deleteBackups: false };
const withDatabase = { currentUpdate: { id: "u1", finishedAt: "2026-12-10T10:05:00Z" } } as unknown as Partial<typeof instance>;

async function openRemoval() {
  await openMenu();
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Remove instance…" })));
  return screen.getByRole("alertdialog", { name: "Remove shop?" });
}
const box = (dialog: HTMLElement, name: string) => within(dialog).getByRole("checkbox", { name });
const ready = { name: "Backups", ready: true };
const checked = (element: HTMLElement) => element.getAttribute("aria-checked") === "true";

test("removing a production instance: a final backup first by default, its name typed, and the button names the removal", async () => {
  del.mockResolvedValue({ data: { runId: "r1", backupId: "b1" }, response: { ok: true, status: 202 } });
  renderRecord("owner", { production: true, ...withDatabase }, ready);
  const dialog = await openRemoval();
  expect(within(dialog).getAllByRole("checkbox").map(checked)).toEqual([false, false, true, false]);
  // It names the storage the backup goes to.
  expect(dialog.textContent).toContain("To Backups. If it fails, the instance stays as it was.");
  // A final backup and deleting the backups exclude each other.
  expect(box(dialog, "Delete its backups").hasAttribute("data-disabled")).toBe(true);
  expect(dialog.textContent).toContain("Not with a final backup.");

  fireEvent.click(box(dialog, "Keep the database"));
  fireEvent.click(box(dialog, "Keep the filestore"));
  const confirm = within(dialog).getByRole("button", { name: "Back up and remove shop, keep its database and filestore" });
  expect(confirm).toHaveProperty("disabled", true);
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Type shop to confirm" }), { target: { value: "shop" } });
  await act(async () => fireEvent.click(confirm));
  expect(del).toHaveBeenCalledWith(
    ...removalCall({ confirmName: "shop", keepDatabase: true, keepFilestore: true, finalBackup: true, deleteBackups: false }),
  );
  expect(push).toHaveBeenCalledWith("/teams/t1/instances");
});

test("removing an instance off production needs no typed name; deleting its backups turns off the final backup", async () => {
  del.mockResolvedValue({ data: { runId: "r1", backupId: null }, response: { ok: true, status: 202 } });
  renderRecord("admin", withDatabase, ready);
  const dialog = await openRemoval();
  expect(within(dialog).queryByRole("textbox")).toBeNull();
  expect(checked(box(dialog, "Take a final backup first"))).toBe(false);
  fireEvent.click(box(dialog, "Delete its backups"));
  expect(box(dialog, "Take a final backup first").hasAttribute("data-disabled")).toBe(true);
  expect(dialog.textContent).toContain("Not while its backups are deleted.");
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Remove shop and its backups" })));
  expect(del).toHaveBeenCalledWith(...removalCall({ ...none, deleteBackups: true }));
});

test("without a ready storage or a database, no final backup, and without a database nothing to keep", async () => {
  del.mockResolvedValue({ data: { runId: "r1", backupId: null }, response: { ok: true, status: 202 } });
  renderRecord("owner", { production: true, ...withDatabase }, null);
  let dialog = await openRemoval();
  expect(checked(box(dialog, "Take a final backup first"))).toBe(false);
  expect(box(dialog, "Take a final backup first").hasAttribute("data-disabled")).toBe(true);
  expect(dialog.textContent).toContain("The team has no backup storage.");
  expect(within(dialog).getByRole("button", { name: "Remove shop" })).toBeDefined();
  cleanup();

  // Its storage isn't ready yet: a server folder being set up.
  renderRecord("owner", { production: true, ...withDatabase }, { name: "Folder", ready: false });
  dialog = await openRemoval();
  expect(checked(box(dialog, "Take a final backup first"))).toBe(false);
  expect(box(dialog, "Take a final backup first").hasAttribute("data-disabled")).toBe(true);
  expect(dialog.textContent).toContain("Folder, where it backs up, isn't ready.");
  cleanup();

  renderRecord("admin", {}, ready);
  dialog = await openRemoval();
  expect(box(dialog, "Take a final backup first").hasAttribute("data-disabled")).toBe(true);
  expect(box(dialog, "Keep the database").hasAttribute("data-disabled")).toBe(true);
  expect(dialog.textContent).toContain("It has no database to back up.");
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Remove shop" })));
  expect(del).toHaveBeenCalledWith(...removalCall(none));
});

test("Stop… asks first, then queues it and says so", async () => {
  post.mockResolvedValue({ data: { runId: "r5" }, response: { ok: true, status: 202 } });
  renderRecord("admin");
  await openMenu();
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Stop…" })));
  expect(post).not.toHaveBeenCalled();
  const confirm = await screen.findByRole("alertdialog", { name: "Stop shop?" });
  expect(confirm.textContent).toContain("Its database and files stay as they are.");
  await act(async () => fireEvent.click(within(confirm).getByRole("button", { name: "Stop" })));
  expect(post).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/stop", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } },
  });
  expect((await screen.findByRole("status")).textContent).toBe("A stop of shop is queued.");
  expect(refresh).toHaveBeenCalled();
});

test("a stopped instance: its status, a banner with Start, Start in the menu at once, and what the API refuses disabled with why", async () => {
  post.mockResolvedValue({ data: { runId: "r6" }, response: { ok: true, status: 202 } });
  renderRecord("owner", { status: "stopped" });
  const header = document.querySelector("[data-page-header]") as HTMLElement;
  expect(within(header).getByText("Stopped")).toBeDefined();
  const band = screen.getByRole("region", { name: "shop is stopped" });
  expect(band.textContent).toContain("Odoo and its scheduled actions are off until it starts");
  expect(screen.getByRole("button", { name: "Update now" }).getAttribute("aria-disabled")).toBe("true");
  expect(screen.getByRole("button", { name: "Update now" }).getAttribute("aria-describedby")).not.toBeNull();

  expect(await openMenu()).toEqual([
    "RestartStart the instance first",
    "Start",
    "Copy database from…Start the instance first",
    "Back up now…",
    "---",
    "Remove instance…",
  ]);
  expect(screen.getByRole("menuitem", { name: "Restart" }).hasAttribute("data-disabled")).toBe(true);
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Start" })));
  expect(screen.queryByRole("alertdialog")).toBeNull();
  const startCall = ["/teams/{teamId}/instances/{instanceId}/start", { params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } } }];
  expect(post).toHaveBeenCalledWith(...startCall);
  expect((await screen.findByRole("status")).textContent).toBe("A start of shop is queued.");

  post.mockClear();
  await act(async () => fireEvent.click(within(band).getByRole("button", { name: "Start" })));
  expect(post).toHaveBeenCalledWith(...startCall);
});

test("a developer sees the stopped banner without Start", () => {
  renderRecord("developer", { status: "stopped" });
  expect(within(screen.getByRole("region", { name: "shop is stopped" })).queryByRole("button")).toBeNull();
});

/** What the command menu reads: the page's actions, in its order. */
function OfferedActions() {
  const actions = useCurrentPageActions();
  return <output aria-label="Offered">{actions.map((action) => action.label).join(", ")}</output>;
}

test.each([
  [
    "owner",
    false,
    "Update now, Log in as…, Open Odoo, Restart, Stop…, Copy database from…, Back up now…, Open shell, Remove instance…",
  ],
  ["owner", true, "Update now, Log in as…, Open Odoo, Restart, Stop…, Back up now…, Open shell, Remove instance…"],
  ["admin", true, "Update now, Log in as…, Open Odoo, Restart, Stop…, Back up now…, Open shell"],
  ["developer", false, "Open Odoo, Open shell"],
  ["developer", true, "Open Odoo"],
] as const)("the command menu's actions for an %s (production: %s): its header's, for the role, and Open shell", (role, production, offered) => {
  render(
    <CommandsProvider>
      <InstanceRecord teamId="t1" role={role} instance={{ ...instance, production }}>
        <p>The tab</p>
      </InstanceRecord>
      <OfferedActions />
    </CommandsProvider>,
  );
  expect(screen.getByRole("status", { name: "Offered" }).textContent).toBe(offered);
});

test("a command runs the button's own handler: Copy database from… opens its dialog", async () => {
  get.mockResolvedValue({ data: [], response: { ok: true, status: 200 } });
  /** Runs an offered action as the command menu does. */
  function RunCommand({ label }: { label: string }) {
    const action = useCurrentPageActions().find((item) => item.label === label);
    return (
      <button type="button" onClick={action?.onClick}>
        Run {label}
      </button>
    );
  }
  render(
    <CommandsProvider>
      <InstanceRecord teamId="t1" role="owner" instance={instance}>
        <p>The tab</p>
      </InstanceRecord>
      <RunCommand label="Copy database from…" />
    </CommandsProvider>,
  );
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Run Copy database from…" })));
  expect(await screen.findByRole("dialog", { name: "Copy a database into shop" })).toBeDefined();
});

const failedUpdate = (trigger: "manual" | "create", upgrade: components["schemas"]["UpdateDto"]["upgrade"]) =>
  ({
    id: "u7",
    instanceId: "k3x9m2pa",
    trigger,
    upgrade,
    database: trigger === "create" ? "create" : "keep",
    copyFromId: null,
    backupId: null,
    repositories: [],
    duplicates: [],
    skippedUpgrades: [],
    status: "failed",
    runId: "r7",
    createdAt: "2026-12-11T10:00:00Z",
    startedAt: "2026-12-11T10:00:01Z",
    finishedAt: "2026-12-11T10:01:00Z",
    currentStep: null,
  }) satisfies components["schemas"]["UpdateDto"];

const failure = { step: "Check out each repository", error: "fatal: repository not found" };

test("a failed last update: a banner under the tabs with its step and error, and Retry, which updates again", async () => {
  post.mockResolvedValue({ data: { update: { id: "u8" } }, response: { ok: true, status: 202 } });
  render(
    <InstanceRecord teamId="t1" role="admin" instance={{ ...instance, latestUpdate: failedUpdate("manual", ["sale"]) }} failure={failure}>
      <p>The tab</p>
    </InstanceRecord>,
  );
  const banner = screen.getByRole("region", { name: "The last update failed" });
  expect(banner.textContent).toContain("at Check out each repository");
  expect(banner.textContent).toContain("fatal: repository not found");
  // Under the page header and its tabs, above the tab.
  const header = document.querySelector("[data-page-header]")!;
  expect(header.contains(banner)).toBe(false);
  expect(header.compareDocumentPosition(banner) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(banner.compareDocumentPosition(screen.getByText("The tab")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  // Retry runs Update now with the failed update's upgrade, and opens the new update.
  await act(async () => fireEvent.click(within(banner).getByRole("button", { name: "Retry" })));
  expect(post).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/updates", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } },
    body: { upgrade: ["sale"] },
  });
  await vi.waitFor(() => expect(push).toHaveBeenCalledWith(`${base}/updates/u8`));
});

test("Retry after a failed creation shows the new admin login first; its refusal shows its message", async () => {
  post.mockResolvedValueOnce({ data: { update: { id: "u9" }, adminPassword: "n3w-Pa55" }, response: { ok: true, status: 202 } });
  render(
    <InstanceRecord
      teamId="t1"
      role="owner"
      instance={{ ...instance, status: "failed", latestUpdate: failedUpdate("create", "none") }}
      failure={{ step: null, error: "Interrupted: Zillsh restarted during this run" }}
    >
      <p>The tab</p>
    </InstanceRecord>,
  );
  const banner = screen.getByRole("region", { name: "The creation failed" });
  expect(banner.textContent).not.toContain(" at ");
  await act(async () => fireEvent.click(within(banner).getByRole("button", { name: "Retry" })));
  expect(post).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/updates", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } },
    body: { upgrade: "none" },
  });
  const shown = await screen.findByRole("alertdialog", { name: "Admin login for shop" });
  expect(within(shown).getByRole("textbox", { name: "Password" })).toHaveProperty("value", "n3w-Pa55");
  fireEvent.click(within(shown).getByRole("button", { name: "Continue" }));
  expect(push).toHaveBeenCalledWith(`${base}/updates/u9`);

  // A server whose connection changed refuses it until it's bootstrapped again.
  post.mockResolvedValueOnce({
    error: { statusCode: 409, code: "server_not_ready", message: "web-1 needs a bootstrap after its connection changed" },
    response: { ok: false, status: 409 },
  });
  await act(async () => fireEvent.click(within(banner).getByRole("button", { name: "Retry" })));
  expect((await screen.findByRole("alert")).textContent).toBe("web-1 needs a bootstrap after its connection changed");
});

test("a developer sees the banner without Retry; a successful last update shows none", () => {
  render(
    <InstanceRecord teamId="t1" role="developer" instance={{ ...instance, latestUpdate: failedUpdate("manual", "none") }} failure={failure}>
      <p>The tab</p>
    </InstanceRecord>,
  );
  const banner = screen.getByRole("region", { name: "The last update failed" });
  expect(within(banner).queryByRole("button")).toBeNull();
  cleanup();

  renderRecord("owner", { latestUpdate: { ...failedUpdate("manual", "none"), status: "success" } });
  expect(screen.queryByRole("region", { name: /failed/ })).toBeNull();
});
