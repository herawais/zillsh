import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { emitLiveEvent } from "@/components/live/use-live-events";
import type { components } from "@/lib/api/schema";
import { BackupsList, type BackupRow } from "./backups-list";

const { get, post, refresh } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { GET: get, POST: post } }));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, replace: vi.fn() }),
  usePathname: () => "/teams/t1/instances/k3x9m2pa/backups",
  useSearchParams: () => new URLSearchParams(),
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.restoreAllMocks(); // offsetTop
});

const label = "Dec 8, 2026, 10:00 AM UTC";
const backup = (overrides: Partial<BackupRow> = {}): BackupRow => ({
  id: "b1",
  instanceId: "k3x9m2pa",
  name: "shop",
  hostname: "main-acme.zill.test",
  storageId: "st1",
  storageName: "Backups",
  kind: "manual",
  filestore: true,
  odooVersion: "17.0",
  status: "success",
  runId: "r1",
  databaseBytes: 1024,
  filestoreBytes: 2048,
  createdAt: "2026-12-08T10:00:00Z",
  label,
  database: "1 KB",
  files: "2 KB",
  ...overrides,
});
const instance = { id: "k3x9m2pa", hostname: "main-acme.zill.test", serverId: "s1", serverName: "web-1", neutralized: false, stopped: false };

function list(rights: { canDownload: boolean; canRestore: boolean; canCreate?: boolean }, rows = [backup()], fields: Partial<typeof instance> = {}) {
  render(
    <BackupsList
      teamId="t1"
      instance={{ ...instance, ...fields }}
      backups={rows}
      total={rows.length}
      searching={false}
      canCreate={false}
      {...rights}
    />,
  );
}

async function openMenu() {
  await act(async () => fireEvent.click(screen.getByRole("button", { name: `Actions for ${label}` })));
}

async function choose(item: string) {
  await openMenu();
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: item })));
}

test("a finished backup's ⋯ has Download, Restore… for owners and New instance from this backup…; an unfinished one has none", async () => {
  list({ canDownload: true, canRestore: true, canCreate: true }, [backup(), backup({ id: "b2", status: "running", label: "later" })]);
  expect(screen.getByRole("row", { name: /later/ }).textContent).toContain("Backing up");
  expect(screen.queryByRole("button", { name: "Actions for later" })).toBeNull();
  await openMenu();
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
    "Download",
    "Restore…",
    "New instance from this backup…",
  ]);
  // New instance, with this backup chosen.
  expect(screen.getByRole("menuitem", { name: "New instance from this backup…" }).getAttribute("href")).toBe(
    "/teams/t1/instances/new?backup=b1",
  );
});

test("admins may download but not restore; developers get no menu", async () => {
  list({ canDownload: true, canRestore: false });
  await openMenu();
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Download"]);
  cleanup();

  list({ canDownload: false, canRestore: false });
  expect(screen.getByRole("row", { name: new RegExp(label) }).textContent).toContain("Succeeded");
  expect(screen.queryByRole("button", { name: /^Actions for/ })).toBeNull();
});

test("each backup shows what it holds and the storage that holds it; a database-only one has no Files size", () => {
  list({ canDownload: false, canRestore: false }, [
    backup(),
    backup({
      id: "b2",
      storageId: "st2",
      storageName: "Folder",
      label: "later",
      filestore: false,
      filestoreBytes: null,
      files: "–",
    }),
  ]);
  const headers = screen.getAllByRole("columnheader").map((header) => header.textContent);
  expect(headers).toEqual(["Time", "Kind", "Contents", "Storage", "Database", "Files", "Status"]);
  const cells = (name: RegExp) =>
    within(screen.getByRole("row", { name })).getAllByRole("cell").map((cell) => cell.textContent);
  expect(cells(new RegExp(label)).slice(0, 6)).toEqual([label, "Manual", "With filestore", "Backups", "1 KB", "2 KB"]);
  // Empty, not 0: it holds no filestore.
  expect(cells(/later/).slice(0, 6)).toEqual(["later", "Manual", "Database only", "Folder", "1 KB", "–"]);
});

/** The API's download answer, here with Odoo's zip built. */
const links = (fields: Partial<components["schemas"]["DownloadDto"]> = {}) => ({
  data: {
    database: "http://s3:7070/db?sig",
    filestore: "http://s3:7070/fs?sig",
    zip: "http://s3:7070/zip?sig",
    zipBytes: 48213,
    zipRunId: "x1",
    zipServerId: "s2",
    zipBuilding: false,
    expiresInSeconds: 900,
    streamed: false,
    ...fields,
  },
  response: { ok: true, status: 200 },
});
const downloadTitle = `Download the backup of ${label}`;

test("Download offers Odoo's zip and the database alone, never the filestore by itself", async () => {
  get.mockResolvedValue(links());
  list({ canDownload: true, canRestore: false });
  await choose("Download");

  expect(get).toHaveBeenCalledWith("/teams/{teamId}/backups/{backupId}/download", {
    params: { path: { teamId: "t1", backupId: "b1" } },
  });
  const dialog = screen.getByRole("dialog", { name: downloadTitle });
  const zip = await within(dialog).findByRole("link", { name: "Download Odoo backup (.zip)" });
  expect(zip.getAttribute("href")).toBe("http://s3:7070/zip?sig");
  expect(within(dialog).getByRole("link", { name: "Download database only (.dump)" }).getAttribute("href")).toBe(
    "http://s3:7070/db?sig",
  );
  expect(within(dialog).getAllByRole("link")).toHaveLength(2);
  expect(dialog.textContent).toContain("15 minutes");
  // Where each restores: Odoo's database manager, and odoo.sh for the zip.
  expect(dialog.textContent).toContain("dump.sql, the filestore and manifest.json");
  expect(dialog.textContent).toContain("Restore it there or on odoo.sh.");
  expect(dialog.textContent).toContain("Ready, 47 KB.");
});

test("an SFTP or server folder backup downloads through the dashboard's /api, streamed", async () => {
  get.mockResolvedValue(
    links({
      database: "/teams/t1/backups/b1/files/database.dump",
      filestore: "/teams/t1/backups/b1/files/filestore.tar.gz",
      zip: "/teams/t1/backups/b1/files/odoo.zip",
      expiresInSeconds: null,
      streamed: true,
    }),
  );
  list({ canDownload: true, canRestore: false });
  await choose("Download");

  const dialog = screen.getByRole("dialog", { name: downloadTitle });
  expect((await within(dialog).findByRole("link", { name: /\.zip/ })).getAttribute("href")).toBe(
    "/api/teams/t1/backups/b1/files/odoo.zip",
  );
  expect(within(dialog).getByRole("link", { name: /\.dump/ }).getAttribute("href")).toBe(
    "/api/teams/t1/backups/b1/files/database.dump",
  );
  expect(dialog.textContent).toContain("streams");
  expect(dialog.textContent).not.toContain("15 minutes");
});

test("a database-only backup offers its .dump alone", async () => {
  get.mockResolvedValue(links({ filestore: null, zip: null, zipBytes: null, zipRunId: null, zipServerId: null }));
  list({ canDownload: true, canRestore: false }, [backup({ filestore: false, filestoreBytes: null, files: "–" })]);
  await choose("Download");

  const dialog = screen.getByRole("dialog", { name: downloadTitle });
  await within(dialog).findByRole("link", { name: "Download database only (.dump)" });
  expect(within(dialog).getAllByRole("link")).toHaveLength(1);
  expect(within(dialog).queryByRole("button", { name: /Prepare/ })).toBeNull();
  expect(dialog.textContent).toContain("this backup holds no filestore");
});

test("the zip is prepared first: Prepare starts its run, whose log opens, and its link shows once the backup changes", async () => {
  const notBuilt = links({ zip: null, zipBytes: null, zipRunId: null, zipServerId: null });
  const building = links({ zip: null, zipBytes: null, zipBuilding: true });
  get
    .mockResolvedValueOnce(notBuilt)
    .mockResolvedValueOnce(building)
    .mockImplementation(async (path: string) =>
      path.includes("/runs/") ? runAnswer("running", "TASK [backup_export : Write dump.sql] ****\n") : links(),
    );
  post.mockResolvedValue({ data: { runId: "x1", built: false }, response: { ok: true, status: 202 } });
  list({ canDownload: true, canRestore: false });
  await choose("Download");

  const dialog = screen.getByRole("dialog", { name: downloadTitle });
  const prepare = await within(dialog).findByRole("button", { name: "Prepare" });
  expect(dialog.textContent).toContain("Zillsh prepares it once and keeps it beside the backup.");
  expect(within(dialog).queryByRole("link", { name: /\.zip/ })).toBeNull();
  await act(async () => fireEvent.click(prepare));
  expect(post).toHaveBeenCalledWith("/teams/{teamId}/backups/{backupId}/export", {
    params: { path: { teamId: "t1", backupId: "b1" } },
  });

  // Asked again: it is being prepared, with its run's log.
  await vi.waitFor(() => expect(dialog.textContent).toContain("Preparing"));
  expect(dialog.querySelector("[data-status]")!.textContent).toBe("Preparing");
  // Focus moves from Prepare, gone, to its run's log.
  await vi.waitFor(() => expect(document.activeElement).toBe(within(dialog).getByRole("button", { name: "View log" })));
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "View log" })));
  const log = await screen.findByRole("dialog", { name: `Log of Odoo's zip of the backup of ${label}` });
  await vi.waitFor(() => expect(log.querySelector("pre")!.textContent).toContain("Write dump.sql"));
  expect(get).toHaveBeenCalledWith("/teams/{teamId}/servers/{serverId}/runs/{runId}", {
    params: { path: { teamId: "t1", serverId: "s2", runId: "x1" }, query: { logOffset: 0 } },
  });
  await act(async () => fireEvent.click(within(log).getByRole("button", { name: "Close" })));
  await vi.waitFor(() => expect(screen.queryByRole("dialog", { name: /^Log of/ })).toBeNull());

  // Its run ended: the API says the backup changed, and the link shows.
  await act(async () => emitLiveEvent({ type: "changed", kind: "backup", id: "b1" }));
  expect((await within(dialog).findByRole("link", { name: "Download Odoo backup (.zip)" })).getAttribute("href")).toBe(
    "http://s3:7070/zip?sig",
  );
});

test("a failed preparation offers its log and another try; a refusal shows under the zip", async () => {
  get.mockResolvedValue(links({ zip: null, zipBytes: null }));
  post.mockResolvedValue({
    error: { statusCode: 409, message: "The team has no ready server to build the zip on" },
    response: { ok: false, status: 409 },
  });
  list({ canDownload: true, canRestore: false });
  await choose("Download");

  const dialog = screen.getByRole("dialog", { name: downloadTitle });
  const again = await within(dialog).findByRole("button", { name: "Prepare again" });
  expect(dialog.textContent).toContain("The last try failed: its log says why.");
  expect(within(dialog).getByRole("button", { name: "View log" })).toBeDefined();
  await act(async () => fireEvent.click(again));
  expect((await within(dialog).findByRole("alert")).textContent).toBe("The team has no ready server to build the zip on");
});

test("Restore waits for the instance's host name, then restores into it", async () => {
  post.mockResolvedValue({ data: { runId: "r2" }, response: { ok: true, status: 202 } });
  list({ canDownload: true, canRestore: true });
  await choose("Restore…");

  const restore = screen.getByRole("button", { name: "Restore" });
  expect(restore).toHaveProperty("disabled", true);
  fireEvent.change(screen.getByLabelText(/to confirm/), { target: { value: "main-acme.zill.test" } });
  expect(restore).toHaveProperty("disabled", false);
  await act(async () => fireEvent.click(restore));

  expect(post).toHaveBeenCalledWith("/teams/{teamId}/backups/{backupId}/restore", {
    params: { path: { teamId: "t1", backupId: "b1" } },
    body: { instanceId: "k3x9m2pa", confirm: "main-acme.zill.test" },
  });
  await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
});

test("Restore… says when the data are neutralized, as off production in the cluster, and that a stopped instance stays stopped", async () => {
  const rights = { canDownload: true, canRestore: true };
  list(rights);
  await choose("Restore…");
  expect(screen.getByRole("alertdialog").textContent).not.toMatch(/neutralizes|stays stopped/);
  cleanup();

  list(rights, undefined, { neutralized: true, stopped: true });
  await choose("Restore…");
  const { textContent } = screen.getByRole("alertdialog");
  expect(textContent).toContain("Odoo neutralizes the restored data: mail servers, scheduled actions");
  expect(textContent).toContain("It stays stopped until someone starts it.");
});

test("Restore… of a database-only backup says the instance keeps its own filestore", async () => {
  list({ canDownload: true, canRestore: true }, [backup({ filestore: false, filestoreBytes: null, files: "–" })]);
  await choose("Restore…");
  const dialog = screen.getByRole("alertdialog", { name: `Restore the backup of ${label}?` });
  expect(dialog.textContent).toContain("which is database only: the instance keeps its own filestore");
  cleanup();

  list({ canDownload: true, canRestore: true });
  await choose("Restore…");
  expect(screen.getByRole("alertdialog").textContent).toContain("The instance's database and files are replaced");
});

// The end of a backup its storage refused (the owner's, v0.13.0), after the tasks before it.
const refused = [
  ...Array.from({ length: 30 }, (_, step) => `TASK [backup : Step ${step}] ****\nok: [server]\n`),
  "TASK [backup : Report a storage that cannot be reached] ****",
  "[ERROR]: Task failed: Action failed: Could not reach SFTP storage zillsh-backup@host.docker.internal:22: NewFs: couldn't connect SSH",
  'fatal: [server]: FAILED! => {"changed": false, "msg": "Could not reach SFTP storage zillsh-backup@host.docker.internal:22"}',
  "",
  "PLAY RECAP ****",
  "server : ok=13 changed=5 unreachable=0 failed=1",
  "",
  "Zillsh: this backup goes over SFTP to the folder on server localhost, at host.docker.internal port 22.",
  "",
].join("\n");

/** The API's answer for run r1, from `offset` on. */
const runAnswer = (status: "running" | "success" | "failed", log: string, offset = 0) => ({
  data: {
    id: "r1",
    playbook: "instance_backup",
    status,
    createdAt: "2026-12-08T10:00:00Z",
    startedAt: "2026-12-08T10:00:01Z",
    finishedAt: status === "running" ? null : "2026-12-08T10:00:07Z",
    log: log.slice(offset),
    logLength: log.length,
  },
  response: { ok: true, status: 200 },
});
const logTitle = `Log of the backup of ${label}`;
const failed = backup({ status: "failed", databaseBytes: null, filestoreBytes: null, database: "–", files: "–" });

test("a failed backup's row opens its run's log, from the instance's server, at the error", async () => {
  get.mockResolvedValue(runAnswer("failed", refused));
  // Where the failed task's line sits in the panel: jsdom lays nothing out.
  vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
    return this.hasAttribute("data-log-start") ? 1600 : 0;
  });
  list({ canDownload: false, canRestore: false }, [failed]);

  // Anywhere on the row, for everyone: developers too.
  await act(async () => fireEvent.click(screen.getByRole("cell", { name: "Backups" })));
  const dialog = await screen.findByRole("dialog", { name: logTitle });
  expect(get).toHaveBeenCalledWith("/teams/{teamId}/servers/{serverId}/runs/{runId}", {
    params: { path: { teamId: "t1", serverId: "s1", runId: "r1" }, query: { logOffset: 0 } },
  });
  const panel = dialog.querySelector("pre")!;
  await vi.waitFor(() => expect(panel.textContent).toContain("Could not reach SFTP storage"));
  expect(dialog.textContent).toContain("Failed");
  expect(dialog.textContent).toContain("Manual backup to Backups, run on web-1.");

  // It opens with the failed task's line at its top, its error under it, not the log's top.
  const start = panel.querySelector("[data-log-start]")!;
  expect(start.textContent!.split("\n")[0]).toBe("TASK [backup : Report a storage that cannot be reached] ****");
  expect(panel.textContent).toBe(refused);
  expect(panel.scrollTop).toBe(1600);
});

test("a running backup's log follows its run live, to its end", async () => {
  const head = "TASK [backup : Back up the database] ****\n";
  get
    .mockResolvedValueOnce(runAnswer("running", head))
    .mockImplementation(async () => runAnswer("success", `${head}changed: [server]\nPLAY RECAP ****\n`, head.length));
  list({ canDownload: true, canRestore: true }, [backup({ status: "running" })]);

  await act(async () => fireEvent.click(screen.getByRole("button", { name: logTitle })));
  const dialog = await screen.findByRole("dialog", { name: logTitle });
  await vi.waitFor(() => expect(dialog.textContent).toContain("Backing up"));
  expect(dialog.querySelector("pre")!.textContent).toBe(head);
  // A second later, the rest, asked for from where the log stopped.
  await vi.waitFor(() => expect(dialog.textContent).toContain("Succeeded"), { timeout: 3_000 });
  expect(dialog.querySelector("pre")!.textContent).toBe(`${head}changed: [server]\nPLAY RECAP ****\n`);
  expect(get).toHaveBeenLastCalledWith("/teams/{teamId}/servers/{serverId}/runs/{runId}", {
    params: { path: { teamId: "t1", serverId: "s1", runId: "r1" }, query: { logOffset: head.length } },
  });
  expect(dialog.querySelector("[data-log-start]")).toBeNull();
});

test("a backup without a run offers no log", async () => {
  list({ canDownload: true, canRestore: true }, [failed, backup({ id: "b2", runId: null, status: "failed", label: "later" })]);
  expect(screen.getByRole("button", { name: logTitle })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Log of the backup of later" })).toBeNull();
  await act(async () => fireEvent.click(screen.getByRole("cell", { name: "later" })));
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(get).not.toHaveBeenCalled();
});

test("the log opens from the keyboard, and closing it gives focus back to its row", async () => {
  get.mockResolvedValue(runAnswer("failed", refused));
  list({ canDownload: true, canRestore: true }, [failed]);
  const open = screen.getByRole("button", { name: logTitle });
  open.focus();
  // Enter or Space on a button clicks it.
  await act(async () => fireEvent.click(open));
  const dialog = await screen.findByRole("dialog", { name: logTitle });
  await vi.waitFor(() => expect(dialog.contains(document.activeElement)).toBe(true));

  await act(async () => fireEvent.keyDown(document.activeElement!, { key: "Escape" }));
  await vi.waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  await vi.waitFor(() => expect(document.activeElement).toBe(open));
});
