import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { LoginForm } from "./login-form";

const { post, replace } = vi.hoisted(() => ({ post: vi.fn(), replace: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { POST: post } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace }) }));

beforeEach(() => window.history.replaceState(null, "", "/login"));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function logIn() {
  render(<LoginForm />);
  fireEvent.change(screen.getByLabelText("Email"), { target: { value: "ada@example.com" } });
  fireEvent.change(screen.getByLabelText("Password"), { target: { value: "a password" } });
  fireEvent.click(screen.getByRole("button", { name: "Log in" }));
}

test("disables the button while logging in, then returns to the page asked for", async () => {
  window.history.replaceState(null, "", "/login?next=%2Fservers%3Fx%3D1");
  let answer!: (value: unknown) => void;
  post.mockReturnValue(new Promise((resolve) => (answer = resolve)));

  logIn();

  expect(screen.getByRole("button", { name: "Logging in…" })).toHaveProperty("disabled", true);
  expect(post).toHaveBeenCalledWith("/auth/login", {
    body: { email: "ada@example.com", password: "a password" },
  });
  answer({ response: { ok: true, status: 200 } });
  await waitFor(() => expect(replace).toHaveBeenCalledWith("/servers?x=1"));
});

// Spellings that a browser reads differently from a check of the text.
test.each([
  "//evil.example",
  "/\t/evil.example",
  "/\n/evil.example",
  "/\\evil.example",
  "\t//evil.example",
  "https://evil.example/",
  "//[",
  "/.//evil.example",
  "/a/..//evil.example",
  "/.\\/evil.example",
])("never returns to another site: %j", async (next) => {
  window.history.replaceState(null, "", `/login?next=${encodeURIComponent(next)}`);
  post.mockResolvedValue({ response: { ok: true, status: 200 } });

  logIn();

  await waitFor(() => expect(replace).toHaveBeenCalledWith("/"));
});

test("shows the API's error and enables the button again", async () => {
  post.mockResolvedValue({
    error: { message: "Wrong email or password" },
    response: { ok: false, status: 401 },
  });

  logIn();

  expect(await screen.findByText("Wrong email or password")).toBeDefined();
  expect(screen.getByRole("button", { name: "Log in" })).toHaveProperty("disabled", false);
  expect(replace).not.toHaveBeenCalled();
});

test("says clearly when login is throttled", async () => {
  post.mockResolvedValue({
    error: { message: "Too many failed attempts. Try again in 15 minutes." },
    response: { ok: false, status: 429 },
  });

  logIn();

  expect(await screen.findByText("Too many failed attempts")).toBeDefined();
  expect(screen.getByText("Too many failed attempts. Try again in 15 minutes.")).toBeDefined();
});
