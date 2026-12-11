import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { ServerView } from "./server-view";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { GET: get } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
// The charts have tests of their own (metrics.test.tsx).
vi.mock("@/components/metrics", () => ({ ServerMetrics: () => null }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

const summary = { id: "r1", playbook: "server_bootstrap", createdAt: "", startedAt: null, finishedAt: null };
const server = {
  id: "s1",
  name: "web-1",
  host: "testserver",
  port: 22,
  user: "ubuntu",
  createdAt: "",
  publicKey: "ssh-ed25519 AAAA zill",
  thisServer: false,
  hostKeyFingerprint: "SHA256:abc",
};
const ready = {
  ...server,
  status: "ready" as const,
  facts: { ubuntuVersion: "24.04", postgresVersion: "16", nginxVersion: "1.24.0", uvVersion: "0.13.13" },
  latestRun: { ...summary, status: "success" as const },
};

test("a developer sees the status, facts and log, but no controls", () => {
  render(
    <ServerView
      team={{ id: "t1" }}
      initialServer={ready}
      initialRun={{ ...ready.latestRun, log: "PLAY RECAP\n", logLength: 11 }}
      canManage={false}
    />,
  );

  expect(screen.getByText("Ready")).toBeDefined();
  expect(screen.getByText("24.04")).toBeDefined();
  expect(screen.getByLabelText("Run log").textContent).toBe("PLAY RECAP\n");
  expect(screen.queryByRole("button", { name: /Bootstrap|Delete|Check connection/ })).toBeNull();
});

test("while a run is active it asks every 2 seconds, appends only new lines, and stops at the end", async () => {
  vi.useFakeTimers();
  const running = { ...summary, status: "running" as const };
  get.mockImplementation(async (path: string, { params }: { params: { query?: { logOffset: number } } }) => {
    if (path.endsWith("{runId}")) {
      const done = params.query?.logOffset === 7;
      return {
        data: { ...running, status: done ? "success" : "running", log: "line 2\n", logLength: 14 },
      };
    }
    return { data: { ...ready, latestRun: { ...running, status: "success" } } };
  });

  render(
    <ServerView
      team={{ id: "t1" }}
      initialServer={{ ...server, status: "bootstrapping", facts: null, latestRun: running }}
      initialRun={{ ...running, log: "line 1\n", logLength: 7 }}
      canManage
    />,
  );
  expect(get).not.toHaveBeenCalled();

  await act(() => vi.advanceTimersByTimeAsync(2000));

  expect(get).toHaveBeenCalledWith("/teams/{teamId}/servers/{serverId}/runs/{runId}", {
    params: { path: { teamId: "t1", serverId: "s1", runId: "r1" }, query: { logOffset: 7 } },
  });
  expect(screen.getByLabelText("Run log").textContent).toBe("line 1\nline 2\n");
  expect(screen.getByText("Ready")).toBeDefined();

  get.mockClear();
  await act(() => vi.advanceTimersByTimeAsync(6000));
  expect(get).not.toHaveBeenCalled();
});

test("an owner bootstraps again from the page bar; deleting is in its ⋯ menu and the danger zone", async () => {
  render(
    <ServerView
      team={{ id: "t1" }}
      initialServer={ready}
      initialRun={{ ...ready.latestRun, log: "PLAY RECAP\n", logLength: 11 }}
      canManage
    />,
  );

  const primary = document.querySelectorAll("[data-primary-action]");
  expect(Array.from(primary).map((button) => button.textContent)).toEqual(["Bootstrap again"]);
  expect(screen.getByRole("navigation", { name: "Breadcrumb" }).textContent).toBe("Servers/web-1");
  // The record header: its name is the page's one heading, its SSH address a property.
  expect(screen.getAllByRole("heading", { level: 1 }).map((heading) => heading.textContent)).toEqual(["web-1"]);
  const header = document.querySelector("[data-record-header]") as HTMLElement;
  expect(within(header).getByRole("definition").textContent).toBe("ubuntu@testserver:22");

  await act(async () => fireEvent.click(screen.getByRole("button", { name: "More actions" })));
  expect(screen.getByRole("menuitem", { name: "Delete server…" }).hasAttribute("data-destructive")).toBe(true);

  const zone = screen.getByRole("region", { name: "Danger zone" });
  expect(zone.textContent).toContain("Delete server…");
});

test("the server Zillsh runs on says so, and that the installer installed its key", () => {
  render(
    <ServerView
      team={{ id: "t1" }}
      initialServer={{ ...ready, host: "host.docker.internal", user: "root", thisServer: true }}
      initialRun={{ ...ready.latestRun, log: "PLAY RECAP\n", logLength: 11 }}
      canManage
    />,
  );

  // Properties, spaced apart: where it is, and as whom.
  const header = document.querySelector("[data-record-header]") as HTMLElement;
  expect(within(header).getAllByRole("definition").map((value) => value.textContent)).toEqual([
    "This server (where Zillsh runs)",
    "root",
  ]);
  expect(screen.queryByText(/root@host\.docker\.internal/)).toBeNull();
  expect(screen.getByText("Trusted host key:", { exact: false }).textContent).toBe("Trusted host key: SHA256:abc");
  expect(screen.getByRole("textbox", { name: "Zillsh's public key" })).toHaveProperty("readOnly", true);
  expect(screen.getByText("Zillsh's installer installed this key on the machine Zillsh runs on.")).toBeDefined();
  expect(screen.queryByRole("textbox", { name: "Command that installs it" })).toBeNull();
  expect(screen.queryByText(/Run the command on/)).toBeNull();
});
