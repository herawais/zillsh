import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { AddServer } from "./add-server";

const { post, router } = vi.hoisted(() => ({ post: vi.fn(), router: { push: vi.fn() } }));
vi.mock("@/lib/api/client", () => ({ api: { POST: post } }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const breadcrumb = [{ label: "Ops", href: "/teams/t1" }, { label: "Servers", href: "/teams/t1/servers" }, { label: "Add server" }];
const thisServer = () => screen.getByRole("radio", { name: /This server \(where Zillsh runs\)/ });
const another = () => screen.getByRole("radio", { name: /Another server/ });
const tradeOff =
  "An Odoo instance that escapes its Linux user here could reach Zillsh and the SSH keys of your other servers.";

test("without this server prepared, it is today's form: no choice", () => {
  render(<AddServer teamId="t1" breadcrumb={breadcrumb} thisServer={{ available: false }} />);
  expect(screen.queryByRole("radiogroup")).toBeNull();
  for (const name of ["Name", "Host", "SSH user"]) expect(screen.getByRole("textbox", { name })).toBeDefined();
  expect(screen.getByRole("spinbutton", { name: "SSH port" })).toBeDefined();
  expect(screen.queryByText(tradeOff)).toBeNull();
});

test("prepared, it starts with two choices, this server chosen: a name and the trade-off only", () => {
  render(<AddServer teamId="t1" breadcrumb={breadcrumb} thisServer={{ available: true }} />);
  expect(screen.getByRole("radiogroup", { name: "Which server" })).toBeDefined();
  expect(thisServer().getAttribute("aria-checked")).toBe("true");
  expect(another().getAttribute("aria-checked")).toBe("false");
  expect(screen.getAllByRole("textbox").map((box) => box.getAttribute("name"))).toEqual(["name"]);
  expect(screen.getByText(tradeOff)).toBeDefined();
  const buttons = screen.getAllByRole("button").map((button) => button.textContent);
  expect(buttons.slice(-2)).toEqual(["Cancel", "Add server"]);
  expect(screen.getByRole("button", { name: "Add server" })).toHaveProperty("disabled", true);
});

test("adding this server opens its page, where its bootstrap runs", async () => {
  post.mockResolvedValue({ data: { id: "s9", status: "bootstrapping" }, response: { ok: true, status: 201 } });
  render(<AddServer teamId="t1" breadcrumb={breadcrumb} thisServer={{ available: true }} />);
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "zillsh-host" } });
  fireEvent.click(screen.getByRole("button", { name: "Add server" }));

  expect(post).toHaveBeenCalledWith("/teams/{teamId}/this-server", {
    params: { path: { teamId: "t1" } },
    body: { name: "zillsh-host" },
  });
  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/teams/t1/servers/s9"));
});

test("the API's refusal shows in the form", async () => {
  post.mockResolvedValue({
    error: { statusCode: 409, message: "Another team already manages this server" },
    response: { ok: false, status: 409 },
  });
  render(<AddServer teamId="t1" breadcrumb={breadcrumb} thisServer={{ available: true }} />);
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "zillsh-host" } });
  fireEvent.click(screen.getByRole("button", { name: "Add server" }));
  expect(await screen.findByText("Another team already manages this server")).toBeDefined();
  expect(router.push).not.toHaveBeenCalled();
});

test("choosing another server shows today's form", () => {
  render(<AddServer teamId="t1" breadcrumb={breadcrumb} thisServer={{ available: true }} />);
  fireEvent.click(another());
  expect(another().getAttribute("aria-checked")).toBe("true");
  for (const name of ["Name", "Host", "SSH user"]) expect(screen.getByRole("textbox", { name })).toBeDefined();
  expect(screen.queryByText(tradeOff)).toBeNull();
  expect(screen.getByRole("button", { name: "Save" })).toBeDefined();
});

test("taken, this server says another team manages it and can't be chosen", () => {
  render(<AddServer teamId="t1" breadcrumb={breadcrumb} thisServer={{ available: true, taken: true }} />);
  expect(screen.getByText(/Managed by another team/)).toBeDefined();
  expect(thisServer().getAttribute("aria-disabled")).toBe("true");
  expect(another().getAttribute("aria-checked")).toBe("true");
  fireEvent.click(thisServer());
  expect(another().getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole("textbox", { name: "Host" })).toBeDefined();
});
