import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { InstanceLog } from "./instance-log";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { GET: get } }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

const answer = (lines: string[]) => ({ data: { lines }, response: { status: 200 } });

test("shows the last lines, oldest first, asks again every 2 seconds, and stops when closed", async () => {
  vi.useFakeTimers();
  get.mockResolvedValueOnce(answer(["odoo: Odoo version 17.0", "odoo: database: zill_k3x9m2pa"]));
  get.mockResolvedValueOnce(answer(["odoo: Odoo version 17.0", "odoo: database: zill_k3x9m2pa", "werkzeug: GET /web/login"]));

  const { unmount } = render(<InstanceLog teamId="t1" instanceId="k3x9m2pa" />);
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(get).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/log", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa" }, query: { lines: 200 } },
  });
  expect(screen.getByLabelText("Odoo log").textContent).toBe(
    "odoo: Odoo version 17.0\nodoo: database: zill_k3x9m2pa",
  );

  await act(() => vi.advanceTimersByTimeAsync(1999));
  expect(get).toHaveBeenCalledTimes(1);
  await act(() => vi.advanceTimersByTimeAsync(1));
  expect(get).toHaveBeenCalledTimes(2);
  expect(screen.getByLabelText("Odoo log").textContent).toMatch(/\nwerkzeug: GET \/web\/login$/);

  unmount();
  await act(() => vi.advanceTimersByTimeAsync(10_000));
  expect(get).toHaveBeenCalledTimes(2);
});

test("shows the API's error and keeps asking", async () => {
  vi.useFakeTimers();
  get.mockResolvedValueOnce({ error: { message: "Could not read the log from the server" }, response: { status: 503 } });
  get.mockResolvedValueOnce(answer(["odoo: Odoo version 17.0"]));

  render(<InstanceLog teamId="t1" instanceId="k3x9m2pa" />);
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(screen.getByRole("alert").textContent).toBe("Could not read the log from the server");

  await act(() => vi.advanceTimersByTimeAsync(2000));
  expect(screen.queryByRole("alert")).toBeNull();
  expect(screen.getByLabelText("Odoo log").textContent).toBe("odoo: Odoo version 17.0");
});
