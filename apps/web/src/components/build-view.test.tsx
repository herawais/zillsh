import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { BuildView } from "./build-view";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { GET: get } }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

const build = {
  id: "b1",
  branch: "main",
  commit: null,
  commitMessage: null,
  trigger: "manual" as const,
  runId: "r1",
  createdAt: "",
  startedAt: null,
  finishedAt: null,
};

test("while the build runs it asks every second, appends only new lines, and stops at the end", async () => {
  vi.useFakeTimers();
  get.mockResolvedValueOnce({
    data: { ...build, status: "running", log: "fetching\n", logLength: 18 },
  });
  get.mockResolvedValueOnce({
    data: { ...build, status: "success", commit: "a1b2c3d4e5f6a7b8", commitMessage: "Add sale", log: "done\n", logLength: 23 },
  });

  render(
    <BuildView
      teamId="t1"
      projectId="p1"
      initialBuild={{ ...build, status: "queued", log: "queued\n", logLength: 9 }}
    />,
  );
  expect(screen.getByText("Queued")).toBeDefined();

  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(get).toHaveBeenLastCalledWith("/teams/{teamId}/projects/{projectId}/builds/{buildId}", {
    params: { path: { teamId: "t1", projectId: "p1", buildId: "b1" }, query: { logOffset: "9" } },
  });
  expect(screen.getByLabelText("Build log").textContent).toBe("queued\nfetching\n");

  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(get).toHaveBeenLastCalledWith(expect.anything(), expect.objectContaining({
    params: expect.objectContaining({ query: { logOffset: "18" } }),
  }));
  expect(screen.getByLabelText("Build log").textContent).toBe("queued\nfetching\ndone\n");
  expect(screen.getByText("Succeeded")).toBeDefined();
  expect(screen.getByText("a1b2c3d4e5f6")).toBeDefined();

  get.mockClear();
  await act(() => vi.advanceTimersByTimeAsync(5000));
  expect(get).not.toHaveBeenCalled();
});
