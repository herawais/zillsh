import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { components } from "@/lib/api/schema";
import { LiveToasts } from "./toasts";
import { emitLiveEvent } from "./use-live-events";

type Activity = components["schemas"]["ActivityDto"];

const activity = (fields: Partial<Activity>): Activity => ({
  id: "1",
  kind: "update.succeeded",
  message: "Update of shop succeeded",
  link: null,
  instanceId: "k3x9m2pa",
  relatedInstanceId: null,
  serverId: "s1",
  actor: null,
  createdAt: "2026-12-08T12:14:22.363Z",
  ...fields,
});

const arrive = (fields: Partial<Activity>) =>
  act(() => emitLiveEvent({ type: "activity", activity: activity(fields) }));

beforeEach(() => {
  // Sonner follows the system theme through matchMedia, which jsdom lacks.
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
  }));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

test("toasts a failed update with a link, but not a queued one or a click's echo", async () => {
  render(<LiveToasts />);
  arrive({ id: "1", kind: "update.queued", message: "Update of shop queued" });
  arrive({ id: "2", kind: "instance.production_changed", message: "shop is now production" });
  arrive({
    id: "3",
    kind: "update.failed",
    message: "Update of shop failed",
    link: "/teams/t1/instances/k3x9m2pa/updates/u1",
  });

  expect(await screen.findByText("Update of shop failed")).toBeDefined();
  const link = screen.getByRole("link", { name: "View Update of shop failed" });
  expect(link.getAttribute("href")).toBe("/teams/t1/instances/k3x9m2pa/updates/u1");
  expect(screen.queryByText("Update of shop queued")).toBeNull();
  expect(screen.queryByText("shop is now production")).toBeNull();
  expect(document.querySelectorAll("[data-sonner-toast]")).toHaveLength(1);
});

test("keeps at most three toasts", async () => {
  render(<LiveToasts />);
  const outcomes: [Activity["kind"], string][] = [
    ["instance.created", "Instance shop created"],
    ["backup.failed", "Backup of shop failed"],
    ["restore.succeeded", "Restore into shop-test succeeded"],
    ["alert.raised", "Disk of box-1 above 90 %"],
    ["server.unreachable", "Server box-1 is unreachable"],
  ];
  outcomes.forEach(([kind, message], index) => arrive({ id: String(index + 1), kind, message }));

  // The newest three stay; the older ones are dismissed.
  expect(await screen.findByText("Server box-1 is unreachable")).toBeDefined();
  await waitFor(() => expect(screen.queryByText("Instance shop created")).toBeNull());
  await waitFor(() => expect(screen.queryByText("Backup of shop failed")).toBeNull());
  const shown = [...document.querySelectorAll("[data-sonner-toast]")].map((toast) => toast.textContent);
  expect(shown).toHaveLength(3);
  expect(shown.join(" ")).toContain("Restore into shop-test succeeded");
  expect(shown.join(" ")).toContain("Disk of box-1 above 90 %");
});

test("toasts a settings run's outcome, but not its queueing", async () => {
  render(<LiveToasts />);
  const link = "/teams/t1/instances/k3x9m2pa/settings";
  arrive({ id: "1", kind: "settings.queued", message: "Settings change for shop queued", link });
  arrive({ id: "2", kind: "settings.applied", message: "Settings applied to shop", link });
  arrive({ id: "3", kind: "settings.failed", message: "Settings change for shop failed", link });

  expect(await screen.findByText("Settings applied to shop")).toBeDefined();
  expect(await screen.findByText("Settings change for shop failed")).toBeDefined();
  expect(screen.queryByText("Settings change for shop queued")).toBeNull();
  const view = screen.getByRole("link", { name: "View Settings change for shop failed" });
  expect(view.getAttribute("href")).toBe(link);
  // A success and an error, as for updates (earlier tests' toasts may still be there).
  const typeOf = (message: string) =>
    [...document.querySelectorAll("[data-sonner-toast]")]
      .find((toast) => toast.textContent?.includes(message))
      ?.getAttribute("data-type");
  expect(typeOf("Settings applied to shop")).toBe("success");
  expect(typeOf("Settings change for shop failed")).toBe("error");
});
