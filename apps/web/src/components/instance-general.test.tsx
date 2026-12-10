import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { InstanceGeneral, productionChange } from "./instance-general";

const { patch, refresh } = vi.hoisted(() => ({ patch: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { PATCH: patch } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const shop = { id: "k3x9m2pa", name: "shop", serverName: "web-1", odooVersion: "17.0" as const, domain: null, production: false };

function renderGeneral(rights: { canEdit: boolean; canSwitchProduction: boolean }, instance = shop) {
  render(<InstanceGeneral teamId="t1" instance={instance} baseDomain="zill.test" letsEncrypt={false} {...rights} />);
}

const box = (name: string) => screen.getByRole("textbox", { name }) as HTMLInputElement;

test("name, server and version as text, not fields; the domain editable, empty for <name>.<base domain>", () => {
  renderGeneral({ canEdit: true, canSwitchProduction: true });
  const facts = screen.getAllByRole("term").map((term) => [term.textContent, term.nextElementSibling?.textContent]);
  expect(facts).toEqual([
    ["Name", "shop"],
    ["Server", "web-1"],
    ["Odoo version", "17.0"],
  ]);
  expect(screen.queryByRole("textbox", { name: "Name" })).toBeNull();
  expect(screen.queryByRole("textbox", { name: "Server" })).toBeNull();
  expect(screen.queryByRole("textbox", { name: "Odoo version" })).toBeNull();
  expect(box("Domain").readOnly).toBe(false);
  expect(box("Domain").placeholder).toBe("shop.zill.test");
  expect(screen.getByText(/Leave empty for shop.zill.test/)).toBeDefined();
  expect(screen.getByRole("switch", { name: "Production" }).hasAttribute("data-disabled")).toBe(false);
});

test("Save sends the domain and links to the update it queued", async () => {
  patch.mockResolvedValue({ data: { instance: shop, update: { id: "u4" } }, response: { ok: true, status: 200 } });
  renderGeneral({ canEdit: true, canSwitchProduction: false });
  // The footer shows once the form has changes.
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  fireEvent.change(box("Domain"), { target: { value: "Shop.Example.com" } });
  expect(screen.getByRole("button", { name: "Save" })).toBeDefined();
  await act(async () => fireEvent.submit(box("Domain").form!));
  expect(patch).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } },
    body: { domain: "shop.example.com" },
  });
  const status = await screen.findByRole("status");
  expect(within(status).getByRole("link", { name: "View the update" }).getAttribute("href")).toBe(
    "/teams/t1/instances/k3x9m2pa/updates/u4",
  );
});

test("a taken host name shows under Domain", async () => {
  patch.mockResolvedValue({ error: { statusCode: 409, message: "That host name is taken" }, response: { ok: false, status: 409 } });
  renderGeneral({ canEdit: true, canSwitchProduction: false });
  fireEvent.change(box("Domain"), { target: { value: "taken.example.com" } });
  await act(async () => fireEvent.submit(box("Domain").form!));
  expect(box("Domain").getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByText("That host name is taken")).toBeDefined();
});

test("an owner switches production after a confirm that names what changes", async () => {
  patch.mockResolvedValue({ data: { instance: shop, update: { id: "u9" } }, response: { ok: true, status: 200 } });
  renderGeneral({ canEdit: true, canSwitchProduction: true });
  await act(async () => fireEvent.click(screen.getByRole("switch", { name: "Production" })));
  const confirm = screen.getByRole("alertdialog", { name: "Make shop production?" });
  expect(confirm.textContent).toContain(productionChange("shop", true).description);
  expect(confirm.textContent).toContain("restarts Odoo");
  await act(async () => fireEvent.click(within(confirm).getByRole("button", { name: "Make it production" })));
  expect(patch).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } },
    body: { production: true },
  });
  expect((await screen.findByRole("status")).textContent).toContain("shop is production now.");
});

test("off production, the confirm says what goes back", () => {
  expect(productionChange("shop", false)).toEqual({
    title: "Take shop off production?",
    description: expect.stringContaining("Its mail is caught instead of sent"),
  });
});

test("an admin can't switch production; a developer sees it all read-only", () => {
  renderGeneral({ canEdit: true, canSwitchProduction: false });
  expect(screen.getByRole("switch", { name: "Production" }).hasAttribute("data-disabled")).toBe(true);
  expect(screen.getByText(/Only owners switch it/)).toBeDefined();
  cleanup();
  renderGeneral({ canEdit: false, canSwitchProduction: false });
  expect(box("Domain")).toHaveProperty("disabled", true);
  expect(screen.queryByRole("button", { name: "Save" })).toBeNull();
  expect(screen.getByText("Only owners and admins can change this instance's settings.")).toBeDefined();
});
