import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { InstanceCpu, InstanceMetrics, ServerMetrics } from "./metrics";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { GET: get } }));

// jsdom measures nothing; the charts only need these to exist.
beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const GB = 1024 ** 3;
const point = {
  t: "2026-12-08T10:00:00.000Z",
  load1: 0.42,
  memoryUsed: 2 * GB,
  memoryTotal: 8 * GB,
  diskUsed: 30 * GB,
  diskTotal: 60 * GB,
};

test("a server's charts, with their values in a table and a range switch", async () => {
  get.mockResolvedValue({ data: [point] });
  render(<ServerMetrics teamId="t1" serverId="s1" />);

  expect(await screen.findByRole("figure", { name: "Memory" })).toBeDefined();
  expect(screen.getByRole("figure", { name: "Load" })).toBeDefined();
  expect(screen.getByRole("figure", { name: "Disk" })).toBeDefined();
  expect(screen.getByText("Now 25%, 2.0 GB of 8.0 GB")).toBeDefined();
  expect(get).toHaveBeenCalledWith("/teams/{teamId}/servers/{serverId}/metrics", {
    params: { path: { teamId: "t1", serverId: "s1" }, query: { range: "1h" } },
  });

  fireEvent.click(screen.getByRole("button", { name: "Show as a table" }));
  const row = screen.getByRole("row", { name: /0\.42/ });
  expect(row.textContent).toContain("25%, 2.0 GB of 8.0 GB");
  expect(row.textContent).toContain("50%, 30.0 GB of 60.0 GB");

  fireEvent.click(screen.getByRole("button", { name: "24 hours" }));
  await vi.waitFor(() =>
    expect(get).toHaveBeenLastCalledWith("/teams/{teamId}/servers/{serverId}/metrics", {
      params: { path: { teamId: "t1", serverId: "s1" }, query: { range: "24h" } },
    }),
  );
});

test("an instance's memory and CPU, and a word when there are no readings yet", async () => {
  get.mockResolvedValue({ data: [] });
  render(<InstanceMetrics teamId="t1" instanceId="k3x9m2pa" />);

  expect(await screen.findByText(/No readings in this range yet/)).toBeDefined();
  expect(get).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/metrics", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa" }, query: { range: "1h" } },
  });
});

test("without metrics-server: what is missing, never a zero or a wait; what was read before stays, as the last", async () => {
  get.mockResolvedValue({ data: [] });
  const { unmount } = render(<InstanceMetrics teamId="t1" instanceId="k3x9m2pa" available={false} />);
  expect(screen.getByText(/^CPU and memory are unavailable: the cluster's metrics-server/)).toBeDefined();
  await vi.waitFor(() => expect(document.querySelector("[data-slot=skeleton]")).toBeNull());
  expect(screen.queryByText(/No readings/)).toBeNull();
  expect(screen.queryByRole("figure")).toBeNull();
  unmount();

  get.mockResolvedValue({ data: [{ t: point.t, cpu: 0.3, memoryUsed: GB }] });
  render(<InstanceMetrics teamId="t1" instanceId="k3x9m2pa" available={false} />);
  expect((await screen.findByRole("figure", { name: "CPU" })).textContent).toContain("Last 0.30 cores");
});

test("the Overview's CPU line: the last hour, the latest reading, and a summary to read", async () => {
  get.mockResolvedValue({
    data: [
      { t: "2026-12-08T10:00:00.000Z", cpu: 0.8, memoryUsed: GB },
      { t: "2026-12-08T10:01:00.000Z", cpu: null, memoryUsed: GB },
      { t: "2026-12-08T10:02:00.000Z", cpu: 0.3, memoryUsed: GB },
    ],
  });
  render(<InstanceCpu teamId="t1" instanceId="k3x9m2pa" />);

  const figure = await screen.findByRole("figure", { name: "CPU, last hour" });
  expect(get).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/metrics", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa" }, query: { range: "1h" } },
  });
  await vi.waitFor(() => expect(figure.textContent).toContain("0.30 cores now"));
  expect(figure.textContent).toContain("Now 0.30 cores, at most 0.80 cores in the last hour.");
});

test("the CPU line says so when there are no readings yet", async () => {
  get.mockResolvedValue({ data: [] });
  render(<InstanceCpu teamId="t1" instanceId="k3x9m2pa" />);
  expect(await screen.findByText(/No readings in the last hour yet/)).toBeDefined();
});
