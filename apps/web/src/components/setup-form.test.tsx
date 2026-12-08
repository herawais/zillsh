import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { SetupForm } from "./setup-form";

const { post, replace } = vi.hoisted(() => ({ post: vi.fn(), replace: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { POST: post } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function fill(confirm: string) {
  render(<SetupForm />);
  const values = { Name: "Ada Admin", Email: "ada@example.com", Password: "twelve chars!" };
  for (const [label, value] of Object.entries(values)) {
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
  }
  fireEvent.change(screen.getByLabelText("Confirm password"), { target: { value: confirm } });
  fireEvent.click(screen.getByRole("button", { name: "Create account" }));
}

test("creates the first account and opens the dashboard", async () => {
  post.mockResolvedValue({ response: { ok: true, status: 201 } });

  fill("twelve chars!");

  expect(screen.getByRole("button", { name: "Creating account…" })).toHaveProperty("disabled", true);
  expect(post).toHaveBeenCalledWith("/setup", {
    body: { name: "Ada Admin", email: "ada@example.com", password: "twelve chars!" },
  });
  await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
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
