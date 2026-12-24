import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { InstanceMail } from "./instance-mail";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { GET: get } }));

const summary = {
  id: "Ab12Cd34Ef56",
  from: "Odoo <odoo@zill.test>",
  to: ["admin@example.com"],
  subject: "Password reset",
  createdAt: "2026-12-08T10:00:00Z",
};
const message = {
  ...summary,
  date: summary.createdAt,
  text: "Follow this link to reset your password",
  // Untrusted: it must stay in the frame, and the frame must not run or load it.
  html: '<p>Hello <b>Ada</b></p><form action="https://evil.example/"><button>Go</button></form>',
};

beforeEach(() => {
  get.mockImplementation(async (path: string) => ({
    data: path.endsWith("/mail") ? [summary] : message,
    response: { status: 200 },
  }));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

test("lists the caught mail, and opens a message's HTML only in a sandboxed frame", async () => {
  render(<InstanceMail teamId="t1" instanceId="k3x9m2pa" />);

  fireEvent.click(await screen.findByRole("button", { name: "Password reset" }));
  expect(get).toHaveBeenLastCalledWith("/teams/{teamId}/instances/{instanceId}/mail/{messageId}", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa", messageId: summary.id } },
  });
  expect(await screen.findByRole("heading", { name: "Password reset" })).toBeDefined();
  expect(screen.getAllByText("admin@example.com")).toHaveLength(2); // in the list and the message

  const frame = screen.getByTitle("Message: Password reset") as HTMLIFrameElement;
  // No allow-scripts, no allow-same-origin: no token at all.
  expect(frame.getAttribute("sandbox")).toBe("");
  expect(frame.srcdoc.startsWith("<!doctype html>")).toBe(true);
  expect(frame.srcdoc).toContain(
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; form-action 'none'">`,
  );
  // The policy comes before the message, so it applies to all of it.
  expect(frame.srcdoc.indexOf("Content-Security-Policy")).toBeLessThan(frame.srcdoc.indexOf(message.html));
  // The message's markup never reaches the dashboard's own DOM.
  expect(screen.queryByText("Ada")).toBeNull();
  expect(document.querySelector("form")).toBeNull();

  fireEvent.click(screen.getByRole("tab", { name: "Text" }));
  expect(screen.getByText(message.text)).toBeDefined();
});

test("shows a message without HTML as text, and refreshes the list", async () => {
  get.mockImplementation(async (path: string) => ({
    data: path.endsWith("/mail") ? [summary] : { ...message, html: "" },
    response: { status: 200 },
  }));
  render(<InstanceMail teamId="t1" instanceId="k3x9m2pa" />);

  fireEvent.click(await screen.findByRole("button", { name: "Password reset" }));
  expect(await screen.findByText(message.text)).toBeDefined();
  expect(screen.queryByTitle("Message: Password reset")).toBeNull();

  const lists = () => get.mock.calls.filter(([path]) => path.endsWith("/mail")).length;
  expect(lists()).toBe(1);
  await waitFor(() => expect(screen.getByRole("button", { name: "Refresh" })).toHaveProperty("disabled", false));
  fireEvent.click(screen.getByRole("button", { name: "Refresh" }));
  await waitFor(() => expect(lists()).toBe(2));
});

test("shows the API's error when the mail catcher cannot be reached", async () => {
  get.mockResolvedValue({
    error: { message: "The server's mail catcher could not be reached" },
    response: { status: 503 },
  });
  render(<InstanceMail teamId="t1" instanceId="k3x9m2pa" />);

  expect((await screen.findByRole("alert")).textContent).toBe(
    "The server's mail catcher could not be reached",
  );
});

test("in the cluster it says what the shared mail catcher keeps", async () => {
  render(<InstanceMail teamId="t1" instanceId="k3x9m2pa" cluster />);
  expect(await screen.findByText(/newest 500 messages of all its instances/)).toBeDefined();
});
