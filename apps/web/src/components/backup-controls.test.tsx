import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { DownloadBackup, RestoreBackup } from "./backup-controls";

const { get, post, refresh } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { GET: get, POST: post } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

test("Download asks for the two links and offers both", async () => {
  get.mockResolvedValue({
    data: { database: "http://s3:7070/db?sig", filestore: "http://s3:7070/fs?sig", expiresInSeconds: 900 },
    response: { ok: true, status: 200 },
  });
  render(<DownloadBackup teamId="t1" backupId="b1" label="Dec 8, 2026, 10:00 UTC" />);

  fireEvent.click(screen.getByRole("button", { name: "Download Dec 8, 2026, 10:00 UTC" }));

  expect(get).toHaveBeenCalledWith("/teams/{teamId}/backups/{backupId}/download", {
    params: { path: { teamId: "t1", backupId: "b1" } },
  });
  expect((await screen.findByRole("link", { name: "Database" })).getAttribute("href")).toBe("http://s3:7070/db?sig");
  expect(screen.getByRole("link", { name: "Files" }).getAttribute("href")).toBe("http://s3:7070/fs?sig");
});

test("Restore waits for the instance's host name, then restores into it", async () => {
  post.mockResolvedValue({ data: { runId: "r1" }, response: { ok: true, status: 202 } });
  const instance = { id: "k3x9m2pa", hostname: "main-acme.zill.test" };
  render(<RestoreBackup teamId="t1" backupId="b1" instance={instance} label="Dec 8, 2026, 10:00 UTC" />);

  fireEvent.click(screen.getByRole("button", { name: "Restore Dec 8, 2026, 10:00 UTC" }));
  const restore = await screen.findByRole("button", { name: "Restore" });
  expect(restore).toHaveProperty("disabled", true);

  fireEvent.change(screen.getByLabelText(/to confirm/), { target: { value: "main-acme.zill.test" } });
  expect(restore).toHaveProperty("disabled", false);
  fireEvent.click(restore);

  expect(post).toHaveBeenCalledWith("/teams/{teamId}/backups/{backupId}/restore", {
    params: { path: { teamId: "t1", backupId: "b1" } },
    body: { instanceId: "k3x9m2pa", confirm: "main-acme.zill.test" },
  });
  await vi.waitFor(() => expect(refresh).toHaveBeenCalled());
});
