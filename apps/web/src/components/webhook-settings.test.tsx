import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { WebhookSettings } from "./webhook-settings";

const { put, del } = vi.hoisted(() => ({ put: vi.fn(), del: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { PUT: put, DELETE: del } }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

test("saving a webhook URL shows its secret once; removing it hides the secret", async () => {
  put.mockResolvedValue({
    data: { url: "https://hooks.example.com/zill", secret: "whsec-123456" },
    response: { ok: true, status: 200 },
  });
  render(<WebhookSettings teamId="t1" />);

  fireEvent.change(screen.getByLabelText("Webhook URL"), {
    target: { value: "https://hooks.example.com/zill" },
  });
  fireEvent.click(screen.getByRole("button", { name: "Save webhook" }));

  expect(put).toHaveBeenCalledWith("/teams/{teamId}/webhook", {
    params: { path: { teamId: "t1" } },
    body: { url: "https://hooks.example.com/zill" },
  });
  expect(await screen.findByLabelText("Webhook secret")).toHaveProperty("value", "whsec-123456");
  expect(screen.getByText(/It is shown only once/)).toBeDefined();

  del.mockResolvedValue({ response: { ok: true, status: 204 } });
  fireEvent.click(screen.getByRole("button", { name: "Remove webhook" }));
  expect(await screen.findByText("The webhook is removed.")).toBeDefined();
  expect(screen.queryByLabelText("Webhook secret")).toBeNull();
});
