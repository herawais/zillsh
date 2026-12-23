import { act, cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { components } from "@/lib/api/schema";
import { UpdateView } from "./update-view";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { GET: get } }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

type Update = components["schemas"]["UpdateLogDto"];

const update = (fields: Partial<Update>): Update => ({
  id: "u1",
  instanceId: "k3x9m2pa",
  trigger: "manual",
  upgrade: ["sale_custom", "stock_extra"],
  database: "keep",
  copyFromId: null,
  backupId: null,
  repositories: [
    { id: "r1", name: "acme/addons", branch: "main", commit: "a1b2c3d4e5f6a7b8", commitMessage: "Add the sale report" },
    { id: "r2", name: "odoo/enterprise", branch: "17.0", commit: "0f9e8d7c6b5a4321", commitMessage: null },
  ],
  duplicates: [],
  skippedUpgrades: [],
  status: "queued",
  runId: "run1",
  createdAt: "2026-12-10T10:00:00Z",
  startedAt: null,
  finishedAt: null,
  currentStep: null,
  log: "",
  logLength: 0,
  ...fields,
});

test("shows the trigger, the upgrade, each repository's commit and the skipped modules", () => {
  render(
    <UpdateView
      teamId="t1"
      initialUpdate={update({
        status: "success",
        startedAt: "2026-12-10T10:00:05Z",
        finishedAt: "2026-12-10T10:01:15Z",
        skippedUpgrades: ["stock_extra"],
        log: "done\n",
        logLength: 5,
      })}
    />,
  );
  const summary = screen.getByRole("region", { name: "Update" });
  expect(within(summary).getByRole("heading", { name: "Update" })).toBeDefined();
  // Its page keeps its address, under …/updates/; its link goes back to the instance's History (T-122).
  expect(within(summary).getByRole("link", { name: "Back to History" }).getAttribute("href")).toBe(
    "/teams/t1/instances/k3x9m2pa/history",
  );
  expect(within(summary).getByText("Succeeded")).toBeDefined();
  expect(summary.textContent).toContain("Upgradesale_custom, stock_extra");
  expect(summary.textContent).toContain("DatabaseKept");
  expect(summary.textContent).toContain("Not installed, so not upgraded: stock_extra");

  const rows = within(document.querySelector("[data-list=secondary]") as HTMLElement).getAllByRole("row").slice(1);
  expect(rows.map((row) => row.textContent)).toEqual([
    "acme/addonsmaina1b2c3d4e5f6Add the sale report",
    "odoo/enterprise17.00f9e8d7c6b5a",
  ]);
  expect(screen.getByLabelText("Update log").textContent).toBe("done\n");
  expect(get).not.toHaveBeenCalled();
});

test("a copy names the instance it came from", () => {
  render(<UpdateView teamId="t1" initialUpdate={update({ trigger: "copy", database: "copy", upgrade: "all", status: "failed" })} copiedFrom="prod" />);
  const summary = screen.getByRole("region", { name: "Update" });
  expect(summary.textContent).toContain("Replaced by a copy of prod");
  expect(summary.textContent).toContain("UpgradeAll modules");
});

test("while the update runs it asks every second, appends only new lines, and stops at the end", async () => {
  vi.useFakeTimers();
  get.mockResolvedValueOnce({ data: update({ status: "running", currentStep: "Install requirements", log: "fetching\n", logLength: 18 }) });
  get.mockResolvedValueOnce({ data: update({ status: "success", log: "done\n", logLength: 23 }) });

  render(<UpdateView teamId="t1" initialUpdate={update({ log: "queued\n", logLength: 9 })} />);
  const title = () => screen.getByRole("heading", { name: "Update" }).parentElement!.textContent;
  expect(title()).toBe("UpdateQueuedWaiting for its turnBack to History");

  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(get).toHaveBeenLastCalledWith("/teams/{teamId}/instances/{instanceId}/updates/{updateId}", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa", updateId: "u1" }, query: { logOffset: 9 } },
  });
  expect(screen.getByLabelText("Update log").textContent).toBe("queued\nfetching\n");
  expect(title()).toBe("UpdateUpdatingInstall requirementsBack to History");

  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(get).toHaveBeenLastCalledWith(
    expect.anything(),
    expect.objectContaining({ params: expect.objectContaining({ query: { logOffset: 18 } }) }),
  );
  expect(screen.getByLabelText("Update log").textContent).toBe("queued\nfetching\ndone\n");
  expect(title()).toBe("UpdateSucceededBack to History");

  get.mockClear();
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(get).not.toHaveBeenCalled();
});
