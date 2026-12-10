import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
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
});

const label = "Dec 8, 2026, 10:00 AM UTC";
const backup = (overrides: Partial<BackupRow> = {}): BackupRow => ({
  id: "b1",
  instanceId: "k3x9m2pa",
  name: "shop",
  hostname: "main-acme.zill.test",
  kind: "manual",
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
const instance = { id: "k3x9m2pa", hostname: "main-acme.zill.test" };

function list(rights: { canDownload: boolean; canRestore: boolean }, rows = [backup()]) {
  render(
    <BackupsList teamId="t1" instance={instance} backups={rows} total={rows.length} searching={false} {...rights} />,
  );
}

async function openMenu() {
  await act(async () => fireEvent.click(screen.getByRole("button", { name: `Actions for ${label}` })));
}

async function choose(item: string) {
  await openMenu();
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: item })));
}

test("a finished backup's ⋯ has Download and, for owners, Restore…; an unfinished one has none", async () => {
  list({ canDownload: true, canRestore: true }, [backup(), backup({ id: "b2", status: "running", label: "later" })]);
  expect(screen.getByRole("row", { name: /later/ }).textContent).toContain("Backing up");
  expect(screen.queryByRole("button", { name: "Actions for later" })).toBeNull();
  await openMenu();
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Download", "Restore…"]);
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

test("Download asks for the two links and offers both", async () => {
  get.mockResolvedValue({
    data: { database: "http://s3:7070/db?sig", filestore: "http://s3:7070/fs?sig", expiresInSeconds: 900 },
    response: { ok: true, status: 200 },
  });
  list({ canDownload: true, canRestore: false });
  await choose("Download");

  expect(get).toHaveBeenCalledWith("/teams/{teamId}/backups/{backupId}/download", {
    params: { path: { teamId: "t1", backupId: "b1" } },
  });
  const dialog = screen.getByRole("alertdialog", { name: `Download the backup of ${label}` });
  expect((await screen.findByRole("link", { name: "Database" })).getAttribute("href")).toBe("http://s3:7070/db?sig");
  expect(screen.getByRole("link", { name: "Files" }).getAttribute("href")).toBe("http://s3:7070/fs?sig");
  expect(dialog.textContent).toContain("15 minutes");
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
