import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { Setup } from "./setup-form";

const { post, replace } = vi.hoisted(() => ({ post: vi.fn(), replace: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { POST: post } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const token = "the-token-from-the-link";

function fill(confirm: string) {
  render(<Setup token={token} tokenValid />);
  const values = { Name: "Ada Admin", Email: "ada@example.com", Password: "twelve chars!" };
  for (const [label, value] of Object.entries(values)) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
  fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: confirm } });
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
}

/** The card for a missing or bad link: both ways to get a new one, and no form. */
function expectNoForm() {
  const docker = screen.getByRole("region", { name: "With Docker" });
  expect(
    within(docker).getByText(
      "sudo docker compose -f /opt/zillsh/compose.prod.yml exec api node dist/cli.js setup-token",
    ),
  ).toBeDefined();
  expect(docker.textContent).not.toContain("install.sh");
  const native = screen.getByRole("region", { name: "Without Docker" });
  expect(within(native).getByText("Run the installer again: it prints a fresh link.")).toBeDefined();
  expect(within(native).getByText(/curl -fsSL \S+\/install\.sh \| sudo bash/)).toBeDefined();
  expect(native.textContent).not.toContain("docker compose");
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("button")).toBeNull();
}

test("without a token, asks for the installer's link", () => {
  render(<Setup tokenValid={false} />);

  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Open the setup link the installer printed");
  expectNoForm();
});

test("with a token the API refuses, says the link is invalid or has expired", () => {
  render(<Setup token={token} tokenValid={false} />);

  expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("This setup link is invalid or has expired");
  expectNoForm();
});

test("with a valid token, creates the first account with it and opens the dashboard", async () => {
  post.mockResolvedValue({ response: { ok: true, status: 201 } });

  fill("twelve chars!");

  expect(screen.getByRole("button", { name: "Creating account…" })).toHaveProperty("disabled", true);
  expect(post).toHaveBeenCalledWith("/setup", {
    body: { name: "Ada Admin", email: "ada@example.com", password: "twelve chars!", token },
  });
  await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
});

test("switches to the invalid-link card when the API refuses the token on submit", async () => {
  post.mockResolvedValue({
    error: { message: "This setup link is invalid or has expired" },
    response: { ok: false, status: 403 },
  });

  fill("twelve chars!");

  expect(await screen.findByRole("heading", { name: "This setup link is invalid or has expired" })).toBeDefined();
  expectNoForm();
  expect(replace).not.toHaveBeenCalled();
});

test("stops when the passwords do not match", () => {
  fill("something else");

  expect(screen.getByText("The passwords do not match.")).toBeDefined();
  expect(screen.getByLabelText("Confirm password").getAttribute("aria-invalid")).toBe("true");
  expect(post).not.toHaveBeenCalled();
});

test("shows the API's validation messages", async () => {
  post.mockResolvedValue({
    error: { message: ["email must be an email", "name should not be empty"] },
    response: { ok: false, status: 400 },
  });

  fill("twelve chars!");

  expect(await screen.findByText("email must be an email. name should not be empty")).toBeDefined();
  // The message shows before the transition ends; the button comes back with it.
  expect(await screen.findByRole("button", { name: "Create account" })).toHaveProperty("disabled", false);
});
