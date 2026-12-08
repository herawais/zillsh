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
