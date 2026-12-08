import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { WebhookSettings } from "./webhook-settings";

const { put, del, refresh } = vi.hoisted(() => ({ put: vi.fn(), del: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { PUT: put, DELETE: del } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

test("saving a webhook URL shows its secret once", async () => {
  put.mockResolvedValue({
    data: { url: "https://hooks.example.com/zill", secret: "whsec-123456" },
    response: { ok: true, status: 200 },
  });
  render(<WebhookSettings teamId="t1" url={null} />);
  expect(screen.getByText("No webhook is set.")).toBeDefined();
  expect(screen.queryByRole("button", { name: "Remove webhook…" })).toBeNull();

  fireEvent.change(screen.getByLabelText("Webhook URL"), {
    target: { value: "https://hooks.example.com/zill" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save" }));

  expect(put).toHaveBeenCalledWith("/teams/{teamId}/webhook", {
    params: { path: { teamId: "t1" } },
    body: { url: "https://hooks.example.com/zill" },
  });
  expect(await screen.findByLabelText("Webhook secret")).toHaveProperty("value", "whsec-123456");
  expect(screen.getByText(/It is shown only once/)).toBeDefined();
  expect(refresh).toHaveBeenCalled();
});

test("shows the webhook that is set, and removes it", async () => {
  del.mockResolvedValue({ response: { ok: true, status: 204 } });
  render(<WebhookSettings teamId="t1" url="https://hooks.example.com/zill" />);

  expect(screen.getByLabelText("Webhook URL")).toHaveProperty("value", "https://hooks.example.com/zill");
  expect(screen.queryByLabelText("Webhook secret")).toBeNull();
  // In the danger zone, and only after confirming.
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Remove webhook…" })));
  expect(del).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Remove webhook" })));

  expect(del).toHaveBeenCalledWith("/teams/{teamId}/webhook", { params: { path: { teamId: "t1" } } });
  expect(await screen.findByText("The webhook is removed.")).toBeDefined();
  expect(screen.getByLabelText("Webhook URL")).toHaveProperty("value", "");
});
