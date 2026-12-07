import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { DomainSettings } from "./domain-settings";

const { patch, refresh } = vi.hoisted(() => ({ patch: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { PATCH: patch } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const team = { id: "t1", baseDomain: null, tls: "none" as const, tlsEmail: null };

test("asks for an email only with Let's Encrypt, and saves what is set", async () => {
  patch.mockResolvedValue({ response: { ok: true, status: 200 } });
  render(<DomainSettings team={team} />);

  expect(screen.queryByLabelText("Let's Encrypt email")).toBeNull();
  fireEvent.change(screen.getByLabelText("Base domain"), { target: { value: "zill.test" } });
  fireEvent.change(screen.getByLabelText("Certificates"), { target: { value: "letsencrypt" } });
  fireEvent.change(screen.getByLabelText("Let's Encrypt email"), { target: { value: "ops@example.com" } });
  fireEvent.click(screen.getByRole("button", { name: "Save domain" }));

  expect(patch).toHaveBeenCalledWith("/teams/{teamId}", {
    params: { path: { teamId: "t1" } },
    body: { baseDomain: "zill.test", tls: "letsencrypt", tlsEmail: "ops@example.com" },
  });
  expect(await screen.findByText("Saved.")).toBeDefined();
});
