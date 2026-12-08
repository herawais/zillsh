import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { StorageSettings } from "./storage-settings";

const { put, refresh } = vi.hoisted(() => ({ put: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { PUT: put } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const stored = {
  endpoint: "http://s3:7070",
  region: "us-east-1",
  bucket: "zill-backups",
  prefix: "",
  accessKey: "zill-dev",
  keepDaily: 7,
  keepWeekly: 4,
  keepMonthly: 3,
};

test("a later save leaves the secret out, keeping the stored one, and shows the API's check", async () => {
  put.mockResolvedValue({
    error: { message: "AccessDenied: Access Denied." },
    response: { ok: false, status: 422 },
  });
  render(<StorageSettings teamId="t1" storage={stored} />);

  expect(screen.getByLabelText("Secret key")).toHaveProperty("value", "");
  expect(screen.getByText(/Leave it empty to keep the stored one/)).toBeDefined();
  fireEvent.change(screen.getByLabelText("Daily"), { target: { value: "14" } });
  fireEvent.click(screen.getByRole("button", { name: "Save storage" }));

  expect(put).toHaveBeenCalledWith("/teams/{teamId}/backup-storage", {
    params: { path: { teamId: "t1" } },
    body: { ...stored, keepDaily: 14 },
  });
  expect(await screen.findByText("The storage refused the check")).toBeDefined();
  expect(screen.getByText("AccessDenied: Access Denied.")).toBeDefined();
});

test("the first save sends the secret key and confirms the check", async () => {
  put.mockResolvedValue({ data: stored, response: { ok: true, status: 200 } });
  render(<StorageSettings teamId="t1" storage={null} />);

  for (const [label, value] of [
    ["Endpoint", "http://s3:7070"],
    ["Region", "us-east-1"],
    ["Bucket", "zill-backups"],
    ["Access key", "zill-dev"],
    ["Secret key", "zill-dev-secret-key"],
  ]) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
  fireEvent.click(screen.getByRole("button", { name: "Save storage" }));

  expect(put.mock.calls[0][1].body).toMatchObject({ secretKey: "zill-dev-secret-key", keepDaily: 7 });
  expect(await screen.findByText(/wrote a test object/)).toBeDefined();
  expect(refresh).toHaveBeenCalled();
});
