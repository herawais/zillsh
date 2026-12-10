import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { hostNameOf, NewInstanceForm } from "./new-instance";

const { post, router } = vi.hoisted(() => ({ post: vi.fn(), router: { push: vi.fn() } }));
vi.mock("@/lib/api/client", () => ({ api: { POST: post } }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const breadcrumb = [{ label: "Ops", href: "/teams/t1" }, { label: "Instances" }, { label: "New instance" }];
const servers = [
  { id: "s1", name: "web-1" },
  { id: "s2", name: "web-2" },
];

function renderForm(baseDomain: string | null = "zill.test") {
  render(<NewInstanceForm teamId="t1" breadcrumb={breadcrumb} servers={servers} baseDomain={baseDomain} />);
}

const sections = () => Array.from(document.querySelectorAll("[data-form-section]")).map((s) => s.getAttribute("aria-label"));

test("three sections, Instance, Production and Database, then Create instance", () => {
  renderForm();
  expect(sections()).toEqual(["Instance", "Production", "Database"]);
  expect(screen.getByRole("combobox", { name: "Server" }).textContent).toBe("web-1web-2");
  expect(screen.getByRole("combobox", { name: "Language" })).toHaveProperty("value", "en_US");
  expect(screen.getByRole("combobox", { name: "Country" })).toHaveProperty("value", "");
  expect(screen.getByRole("switch", { name: "Production" }).getAttribute("aria-checked")).toBe("false");
  expect(screen.getByRole("checkbox", { name: "Demo data" }).getAttribute("aria-checked")).toBe("false");
  const domainField = screen.getByRole("textbox", { name: "Domain" }).closest("[data-slot=field]")!;
  expect(domainField.textContent).toContain("Optional. Leave empty for <name>.zill.test.");
  expect(screen.getAllByRole("button").map((button) => button.textContent).slice(-2)).toEqual([
    "Cancel",
    "Create instance",
  ]);
});

test("the host name follows the name as it is typed, or the domain", () => {
  renderForm();
  const host = () => document.querySelector('[aria-live="polite"]')!.textContent;
  expect(host()).toBe("Host name: <name>.zill.test");
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "shop" } });
  expect(host()).toBe("Host name: shop.zill.test");
  fireEvent.change(screen.getByRole("textbox", { name: "Domain" }), { target: { value: "Shop.Example.com" } });
  expect(host()).toBe("Host name: shop.example.com");

  expect(hostNameOf("shop", "", null)).toBeNull();
});

test("Create instance sends the form, then shows the admin login once; Continue opens the instance", async () => {
  post.mockResolvedValue({
    data: { instance: { id: "k3x9m2pa", name: "shop" }, update: { id: "u1" }, adminPassword: "s3cret-Pa55word" },
    response: { ok: true, status: 201 },
  });
  renderForm();
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "shop" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Odoo version" }), { target: { value: "17.0" } });
  fireEvent.change(screen.getByRole("combobox", { name: "Country" }), { target: { value: "BE" } });
  fireEvent.click(screen.getByRole("switch", { name: "Production" }));
  fireEvent.click(screen.getByRole("checkbox", { name: "Demo data" }));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Create instance" })));

  expect(post).toHaveBeenCalledWith("/teams/{teamId}/instances", {
    params: { path: { teamId: "t1" } },
    body: {
      name: "shop",
      serverId: "s1",
      odooVersion: "17.0",
      domain: undefined,
      production: true,
      language: "en_US",
      country: "BE",
      demo: true,
    },
  });
  const dialog = await screen.findByRole("alertdialog", { name: "Admin login for shop" });
  expect(dialog.textContent).toContain("only time it is shown");
  expect(screen.getByRole("textbox", { name: "Password" })).toHaveProperty("value", "s3cret-Pa55word");
  expect(router.push).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  expect(router.push).toHaveBeenCalledWith("/teams/t1/instances/k3x9m2pa");
});

test("a 400 puts each message under its field; a 409 about the name goes under Name", async () => {
  post.mockResolvedValueOnce({
    error: {
      statusCode: 400,
      message: [
        "name must be 2 to 32 lowercase letters, digits and -, starting with a letter and not ending with -",
        "domain must be a lower-case host name, such as shop.example.com",
      ],
    },
    response: { ok: false, status: 400 },
  });
  renderForm();
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "shop" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Domain" }), { target: { value: "x" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Create instance" })));

  const name = screen.getByRole("textbox", { name: "Name" });
  await waitFor(() => expect(name.getAttribute("aria-invalid")).toBe("true"));
  expect(document.getElementById(name.getAttribute("aria-describedby")!.split(" ").at(-1)!)!.textContent).toMatch(
    /^name must be 2 to 32/,
  );
  expect(screen.getByRole("textbox", { name: "Domain" }).getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByText("domain must be a lower-case host name, such as shop.example.com")).toBeDefined();

  post.mockResolvedValueOnce({
    error: { statusCode: 409, message: "This team already has an instance with that name" },
    response: { ok: false, status: 409 },
  });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Create instance" })));
  await screen.findByText("This team already has an instance with that name");
  expect(screen.queryByText(/domain must be/)).toBeNull();
});

test("without a base domain, the domain is required and the host name waits for it", () => {
  renderForm(null);
  expect(screen.getByRole("textbox", { name: "Domain" })).toHaveProperty("required", true);
  expect(screen.getByText(/Required: this team has no base domain/)).toBeDefined();
  expect(document.querySelector('[aria-live="polite"]')!.textContent).toMatch(/enter a domain below/);
});
