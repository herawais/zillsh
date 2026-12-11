import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { Destination } from "./destination-dialog";
import { lastResult, NotificationSettings } from "./notification-settings";

const { post, del, refresh, toast } = vi.hoisted(() => ({
  post: vi.fn(),
  del: vi.fn(),
  refresh: vi.fn(),
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("@/lib/api/client", () => ({ api: { POST: post, PATCH: vi.fn(), DELETE: del } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
vi.mock("sonner", () => ({ toast }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const now = Date.parse("2026-12-11T12:00:00Z");
const destination = (id: string, name: string, fields: Partial<Destination> = {}): Destination => ({
  id,
  name,
  type: "slack",
  urlHint: "https://hooks.slack.com/…/x9Qa",
  events: ["update_failed", "backup_failed", "restore_failed", "server_problems"],
  productionOnly: false,
  lastSuccessAt: null,
  lastFailureAt: null,
  lastError: null,
  createdAt: "2026-12-11T09:00:00Z",
  ...fields,
});

const delivered = destination("d1", "#prod-alerts", {
  productionOnly: true,
  lastSuccessAt: "2026-12-11T11:55:00Z",
  lastFailureAt: "2026-12-11T09:00:00Z",
  lastError: "Answered 500",
});
const failed = destination("d2", "receiver", {
  type: "webhook",
  urlHint: "http://127.0.0.1:9/",
  events: ["update_succeeded"],
  lastSuccessAt: "2026-12-11T08:00:00Z",
  lastFailureAt: "2026-12-11T10:00:00Z",
  lastError: "Answered 404",
});
const quiet = destination("d3", "#deploys", { events: ["update_succeeded", "backup_succeeded"] });

function renderPage(role: "owner" | "admin" | "developer", destinations: Destination[] | null) {
  render(<NotificationSettings teamId="t1" role={role} destinations={destinations} now={now} />);
}

const rows = () => within(screen.getByRole("table")).getAllByRole("row").slice(1);

test("with no destination, says notifications show in the bell only, and offers Add destination", async () => {
  renderPage("owner", []);
  const list = document.querySelector('[data-list="secondary"]')!;
  expect(list.textContent).toContain("No destinations: notifications show in the bell only.");
  // One Add destination, in the empty list, not also beside the heading.
  expect(screen.getAllByRole("button", { name: "Add destination" })).toHaveLength(1);
  expect(within(list as HTMLElement).getByRole("button", { name: "Add destination" })).toBeDefined();
  expect(screen.getByRole("heading", { name: "Destinations" }).parentElement!.textContent).toContain("0");

  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add destination" })));
  expect(screen.getByRole("dialog", { name: "Add destination" })).toBeDefined();
});

test("each row: name and URL hint, type, events and Production only, and the newer of its last results", () => {
  renderPage("owner", [delivered, failed, quiet]);
  const headers = within(screen.getByRole("table")).getAllByRole("columnheader").map((header) => header.textContent);
  expect(headers).toEqual(["Destination", "Type", "Events", "Last result", "Actions"]);
  const [first, second, third] = rows();

  expect(first.textContent).toContain("#prod-alerts");
  expect(first.textContent).toContain("https://hooks.slack.com/…/x9Qa");
  expect(first.textContent).toContain("Slack");
  expect(within(first).getByRole("button", { name: "4 events of #prod-alerts" })).toBeDefined();
  expect(first.textContent).toContain("Production only");
  expect(first.textContent).toContain("Delivered 5 min ago");
  expect(first.textContent).not.toContain("Answered 500");

  expect(second.textContent).toContain("Webhook");
  expect(second.textContent).toContain("http://127.0.0.1:9/");
  expect(within(second).getByRole("button", { name: "1 event of receiver" })).toBeDefined();
  expect(second.textContent).not.toContain("Production only");
  const failure = within(second).getByText("Failed 2 h ago: Answered 404");
  expect(failure.className).toContain("text-destructive");

  expect(third.textContent).toContain("Nothing sent yet");
  expect(screen.getByRole("heading", { name: "Destinations" }).parentElement!.textContent).toContain("3");
  expect(screen.getAllByRole("button", { name: "Add destination" })).toHaveLength(1);
});

test("the last result is whichever is newer; a later success leaves the failure stored but shows Delivered", () => {
  expect(lastResult({ lastSuccessAt: null, lastFailureAt: null, lastError: null }, now)).toBeNull();
  expect(lastResult({ lastSuccessAt: "2026-12-11T11:59:30Z", lastFailureAt: null, lastError: null }, now)).toEqual({
    delivered: true,
    text: "Delivered just now",
  });
  expect(
    lastResult(
      { lastSuccessAt: "2026-12-10T12:00:00Z", lastFailureAt: "2026-12-11T11:00:00Z", lastError: "Timed out after 10 s" },
      now,
    ),
  ).toEqual({ delivered: false, text: "Failed 1 h ago: Timed out after 10 s" });
});

test("a row's events open the list of them, grouped", async () => {
  renderPage("admin", [destination("d4", "#mixed", { events: ["update_failed", "server_ready"] })]);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "2 events of #mixed" })));
  const events = screen.getByRole("dialog", { name: "Events of #mixed" });
  expect(Array.from(events.querySelectorAll("p, li")).map((node) => node.textContent)).toEqual([
    "Problems",
    "Update failed",
    "Successes",
    "Server ready",
  ]);
});

test("Send test: the toast says how it went, and the row's last result is fetched again", async () => {
  renderPage("owner", [delivered, failed]);
  post.mockResolvedValueOnce({ data: { ok: false, error: "Could not connect" }, response: { ok: true, status: 200 } });
  await act(async () => fireEvent.click(within(rows()[1]).getByRole("button", { name: "Send test to receiver" })));
  expect(post).toHaveBeenCalledWith("/teams/{teamId}/destinations/{destinationId}/test", {
    params: { path: { teamId: "t1", destinationId: "d2" } },
  });
  expect(toast.error).toHaveBeenCalledWith("Test message to receiver failed: Could not connect");
  expect(refresh).toHaveBeenCalledTimes(1);

  post.mockResolvedValueOnce({ data: { ok: true, error: null }, response: { ok: true, status: 200 } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Send test to #prod-alerts" })));
  expect(toast.success).toHaveBeenCalledWith("Test message delivered to #prod-alerts");
  expect(refresh).toHaveBeenCalledTimes(2);
});

async function openRowMenu(name: string) {
  await act(async () => fireEvent.click(screen.getByRole("button", { name: `Actions for ${name}` })));
  return Array.from(screen.getByRole("menu").querySelectorAll('[role="menuitem"], [role="separator"]')).map(
    (node) => (node.getAttribute("role") === "separator" ? "---" : node.textContent),
  );
}

test("a row's menu: Edit, then Delete in red; Edit opens the dialog on the destination", async () => {
  renderPage("owner", [delivered]);
  expect(await openRowMenu("#prod-alerts")).toEqual(["Edit…", "---", "Delete…"]);
  expect(screen.getByRole("menuitem", { name: "Delete…" }).hasAttribute("data-destructive")).toBe(true);
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Edit…" })));
  const dialog = screen.getByRole("dialog", { name: "Edit #prod-alerts" });
  expect(within(dialog).getByRole("switch", { name: "Production instances only" }).getAttribute("aria-checked")).toBe(
    "true",
  );
});

test("Delete asks first, naming the destination", async () => {
  del.mockResolvedValue({ response: { ok: true, status: 204 } });
  renderPage("owner", [delivered, failed]);
  await openRowMenu("receiver");
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Delete…" })));
  const confirm = screen.getByRole("alertdialog", { name: "Delete receiver?" });
  expect(del).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(within(confirm).getByRole("button", { name: "Delete destination" })));
  expect(del).toHaveBeenCalledWith("/teams/{teamId}/destinations/{destinationId}", {
    params: { path: { teamId: "t1", destinationId: "d2" } },
  });
  expect(refresh).toHaveBeenCalled();
});

test("admins see the list without Add, Send test or a row menu", () => {
  renderPage("admin", [delivered, failed]);
  expect(rows()).toHaveLength(2);
  expect(rows()[1].textContent).toContain("Failed 2 h ago: Answered 404");
  expect(screen.queryByRole("button", { name: "Add destination" })).toBeNull();
  expect(screen.queryByRole("button", { name: /^Send test/ })).toBeNull();
  expect(screen.queryByRole("button", { name: /^Actions for/ })).toBeNull();
  expect(screen.getByText(/Only owners change them/)).toBeDefined();
});

test("admins with no destination see the empty state without Add destination", () => {
  renderPage("admin", []);
  expect(document.querySelector('[data-list="secondary"]')!.textContent).toBe(
    "No destinations: notifications show in the bell only.",
  );
  expect(screen.queryByRole("button", { name: "Add destination" })).toBeNull();
});

test("developers see that the bell shows the team's notifications, and no list", () => {
  renderPage("developer", null);
  expect(screen.getByRole("region", { name: "Destinations" }).textContent).toContain(
    "The bell at the top shows this team's notifications.",
  );
  expect(screen.queryByRole("table")).toBeNull();
  expect(document.querySelector("[data-list]")).toBeNull();
});
