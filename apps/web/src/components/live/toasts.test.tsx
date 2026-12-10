import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { components } from "@/lib/api/schema";
import { LiveToasts } from "./toasts";
import { emitLiveEvent } from "./use-live-events";

type Activity = components["schemas"]["ActivityDto"];

const activity = (fields: Partial<Activity>): Activity => ({
  id: "1",
  kind: "build.succeeded",
  message: "Build of main on Shop succeeded",
  link: null,
  projectId: "p1",
  branch: "main",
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

test("toasts a failed build with a link, but not a queued one", async () => {
  render(<LiveToasts />);
  arrive({ id: "1", kind: "build.queued", message: "Build of main on Shop queued" });
  arrive({ id: "2", kind: "stage.changed", message: "main on Shop is now production" });
  arrive({
    id: "3",
    kind: "build.failed",
    message: "Build of main on Shop failed",
    link: "/teams/t1/projects/p1/builds/b1",
  });

  expect(await screen.findByText("Build of main on Shop failed")).toBeDefined();
  const link = screen.getByRole("link", { name: "View Build of main on Shop failed" });
  expect(link.getAttribute("href")).toBe("/teams/t1/projects/p1/builds/b1");
  expect(screen.queryByText("Build of main on Shop queued")).toBeNull();
  expect(screen.queryByText("main on Shop is now production")).toBeNull();
  expect(document.querySelectorAll("[data-sonner-toast]")).toHaveLength(1);
});

test("keeps at most three toasts", async () => {
  render(<LiveToasts />);
  const outcomes: [Activity["kind"], string][] = [
    ["build.succeeded", "Build of main on Shop succeeded"],
    ["backup.failed", "Backup of main on Shop failed"],
    ["restore.succeeded", "Restore into staging on Shop succeeded"],
    ["alert.raised", "Disk of box-1 above 90 %"],
    ["server.unreachable", "Server box-1 is unreachable"],
  ];
  outcomes.forEach(([kind, message], index) => arrive({ id: String(index + 1), kind, message }));

  // The newest three stay; the older ones are dismissed.
  expect(await screen.findByText("Server box-1 is unreachable")).toBeDefined();
  await waitFor(() => expect(screen.queryByText("Build of main on Shop succeeded")).toBeNull());
  await waitFor(() => expect(screen.queryByText("Backup of main on Shop failed")).toBeNull());
  const shown = [...document.querySelectorAll("[data-sonner-toast]")].map((toast) => toast.textContent);
  expect(shown).toHaveLength(3);
  expect(shown.join(" ")).toContain("Restore into staging on Shop succeeded");
  expect(shown.join(" ")).toContain("Disk of box-1 above 90 %");
});

test("toasts a settings run's outcome, but not its queueing", async () => {
  render(<LiveToasts />);
  const link = "/teams/t1/projects/p1/instances/k3x9m2pa/settings";
  arrive({ id: "1", kind: "settings.queued", message: "Settings change for main on Shop queued", link });
  arrive({ id: "2", kind: "settings.applied", message: "Settings applied to main on Shop", link });
  arrive({ id: "3", kind: "settings.failed", message: "Settings change for main on Shop failed", link });

  expect(await screen.findByText("Settings applied to main on Shop")).toBeDefined();
  expect(await screen.findByText("Settings change for main on Shop failed")).toBeDefined();
  expect(screen.queryByText("Settings change for main on Shop queued")).toBeNull();
  const view = screen.getByRole("link", { name: "View Settings change for main on Shop failed" });
  expect(view.getAttribute("href")).toBe(link);
  // A success and an error, as for builds (earlier tests' toasts may still be there).
  const typeOf = (message: string) =>
    [...document.querySelectorAll("[data-sonner-toast]")]
      .find((toast) => toast.textContent?.includes(message))
      ?.getAttribute("data-type");
  expect(typeOf("Settings applied to main on Shop")).toBe("success");
  expect(typeOf("Settings change for main on Shop failed")).toBe("error");
});
