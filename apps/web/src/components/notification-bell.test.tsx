import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { emitLiveEvent } from "./live/use-live-events";
import { NotificationBell } from "./notification-bell";

const { get, post } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { GET: get, POST: post } }));
vi.mock("next/navigation", () => ({ useParams: () => ({ teamId: "t1" }) }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const failed = {
  id: "n1",
  kind: "run_failed",
  severity: "warning" as const,
  message: "Build of main on acme failed",
  link: "/teams/t1/projects/p1/builds/b1",
  createdAt: new Date().toISOString(),
  read: false,
};

test("shows the unread count, lists the notifications, and marking all read clears the count", async () => {
  get.mockResolvedValueOnce({ data: { items: [failed], unread: 1 } });
  render(<NotificationBell />);

  const bell = await screen.findByRole("button", { name: "Notifications, 1 unread" });
  get.mockResolvedValue({ data: { items: [failed], unread: 1 } });
  fireEvent.click(bell);
  expect(await screen.findByText("Build of main on acme failed")).toBeDefined();
  expect(screen.getByText(/Warning, .*, unread/)).toBeDefined();
  expect(screen.getByRole("link", { name: "Open" }).getAttribute("href")).toBe(failed.link);

  post.mockResolvedValue({ response: { ok: true, status: 204 } });
  get.mockResolvedValue({ data: { items: [{ ...failed, read: true }], unread: 0 } });
  fireEvent.click(screen.getByRole("button", { name: "Mark all as read" }));

  expect(post).toHaveBeenCalledWith("/teams/{teamId}/notifications/read-all", {
    params: { path: { teamId: "t1" } },
  });
  expect(await screen.findByRole("button", { name: "Notifications" })).toBeDefined();
});

test("loads again when the stream says a notification was raised, and never polls", async () => {
  vi.useFakeTimers({ toFake: ["setInterval"] });
  try {
    get.mockResolvedValue({ data: { items: [], unread: 0 } });
    render(<NotificationBell />);
    expect(await screen.findByRole("button", { name: "Notifications" })).toBeDefined();
    expect(get).toHaveBeenCalledTimes(1);
    act(() => vi.advanceTimersByTime(5 * 60_000));
    expect(get).toHaveBeenCalledTimes(1);

    // Other changes are not the bell's; a raised notification and a reconnect are.
    act(() => emitLiveEvent({ type: "changed", kind: "instance", id: "k3x9m2pa" }));
    expect(get).toHaveBeenCalledTimes(1);
    get.mockResolvedValue({ data: { items: [failed], unread: 1 } });
    act(() => emitLiveEvent({ type: "changed", kind: "notification", id: "n1" }));
    expect(await screen.findByRole("button", { name: "Notifications, 1 unread" })).toBeDefined();
    act(() => emitLiveEvent({ type: "reset" }));
    expect(get).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
  }
});
