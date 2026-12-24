import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { Provider } from "@/lib/providers";
import { AddServer } from "./add-server";

const { get, post, router } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), router: { push: vi.fn() } }));
vi.mock("@/lib/api/client", () => ({ api: { GET: get, POST: post } }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const breadcrumb = [{ label: "Ops", href: "/teams/t1" }, { label: "Servers", href: "/teams/t1/servers" }, { label: "Add server" }];
const thisServer = () => screen.getByRole("radio", { name: /This server \(where Zillsh runs\)/ });
const mine = () => screen.getByRole("radio", { name: /A server I have/ });
const tradeOff =
  "An Odoo instance that escapes its Linux user here could reach Zillsh and the SSH keys of your other servers.";

type Available = { available: boolean; taken?: boolean };

function renderPage(available: Available = { available: false }, providers: Provider[] = [], cluster?: Available) {
  render(<AddServer teamId="t1" breadcrumb={breadcrumb} thisServer={available} thisCluster={cluster} providers={providers} />);
}

/** The Where choices, as their radios name them. */
const choices = () =>
  within(screen.getByRole("radiogroup", { name: "Where" }))
    .getAllByRole("radio")
    .map((radio) => radio.closest("label")!.querySelector("[data-slot=field-label]")!.textContent);

test("without this server prepared or a provider: Where offers a server you have, links to Integrations, and today's form follows", () => {
  renderPage();
  expect(choices()).toEqual(["A server I have"]);
  expect(mine().getAttribute("aria-checked")).toBe("true");
  const where = screen.getByRole("region", { name: "Where" });
  expect(where.textContent).toContain("To have Zillsh create a new server at Hetzner Cloud or DigitalOcean, connect it in");
  expect(within(where).getByRole("link", { name: "Settings → Integrations" }).getAttribute("href")).toBe(
    "/teams/t1/settings/integrations",
  );
  for (const name of ["Name", "Host", "SSH user"]) expect(screen.getByRole("textbox", { name })).toBeDefined();
  expect(screen.getByRole("spinbutton", { name: "SSH port" })).toBeDefined();
  expect(screen.queryByText(tradeOff)).toBeNull();
});

test("prepared, this server comes first and is chosen: a name and the trade-off only", () => {
  renderPage({ available: true });
  expect(choices()).toEqual(["This server (where Zillsh runs)", "A server I have"]);
  expect(thisServer().getAttribute("aria-checked")).toBe("true");
  expect(mine().getAttribute("aria-checked")).toBe("false");
  expect(screen.getAllByRole("textbox").map((box) => box.getAttribute("name"))).toEqual(["name"]);
  expect(screen.getByText(tradeOff)).toBeDefined();
  const buttons = screen.getAllByRole("button").map((button) => button.textContent);
  expect(buttons.slice(-2)).toEqual(["Cancel", "Add server"]);
  expect(screen.getByRole("button", { name: "Add server" })).toHaveProperty("disabled", true);
});

test("adding this server opens its page, where its bootstrap runs", async () => {
  post.mockResolvedValue({ data: { id: "s9", status: "bootstrapping" }, response: { ok: true, status: 201 } });
  renderPage({ available: true });
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "zillsh-host" } });
  fireEvent.click(screen.getByRole("button", { name: "Add server" }));

  expect(post).toHaveBeenCalledWith("/teams/{teamId}/this-server", {
    params: { path: { teamId: "t1" } },
    body: { name: "zillsh-host" },
  });
  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/teams/t1/servers/s9"));
});

test("this cluster, when the chart allowed it: a preview, never the default, added by its name", async () => {
  post.mockResolvedValue({ data: { id: "s8", status: "bootstrapping" }, response: { ok: true, status: 201 } });
  renderPage({ available: false }, [], { available: true });
  expect(choices()).toEqual(["This cluster (where Zillsh runs)Preview", "A server I have"]);
  expect(mine().getAttribute("aria-checked")).toBe("true");
  fireEvent.click(screen.getByRole("radio", { name: /This cluster/ }));
  expect(screen.getAllByRole("textbox").map((box) => box.getAttribute("name"))).toEqual(["name"]);
  expect(screen.queryByText(tradeOff)).toBeNull();
  expect(screen.getByRole("alert").textContent).toMatch(/^A preview: each instance runs in one pod/);
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "k8s" } });
  fireEvent.click(screen.getByRole("button", { name: "Add cluster" }));
  expect(post).toHaveBeenCalledWith("/teams/{teamId}/this-cluster", { params: { path: { teamId: "t1" } }, body: { name: "k8s" } });
  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/teams/t1/servers/s8"));
});

test("this cluster, used by another team, can't be chosen", () => {
  renderPage({ available: false }, [], { available: true, taken: true });
  expect(screen.getByRole("radio", { name: /This cluster/ }).hasAttribute("data-disabled")).toBe(true);
  expect(screen.getByText("Used by another team. Only one team at a time can use it.")).toBeDefined();
});

test("the API's refusal shows in the form", async () => {
  post.mockResolvedValue({
    error: { statusCode: 409, message: "Another team already manages this server" },
    response: { ok: false, status: 409 },
  });
  renderPage({ available: true });
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "zillsh-host" } });
  fireEvent.click(screen.getByRole("button", { name: "Add server" }));
  expect(await screen.findByText("Another team already manages this server")).toBeDefined();
  expect(router.push).not.toHaveBeenCalled();
});

test("choosing a server you have shows today's form", () => {
  renderPage({ available: true });
  fireEvent.click(mine());
  expect(mine().getAttribute("aria-checked")).toBe("true");
  for (const name of ["Name", "Host", "SSH user"]) expect(screen.getByRole("textbox", { name })).toBeDefined();
  expect(screen.queryByText(tradeOff)).toBeNull();
  expect(screen.getByRole("button", { name: "Save" })).toBeDefined();
});

test("taken, this server says another team manages it and can't be chosen", () => {
  renderPage({ available: true, taken: true });
  expect(screen.getByText(/Managed by another team/)).toBeDefined();
  expect(thisServer().getAttribute("aria-disabled")).toBe("true");
  expect(mine().getAttribute("aria-checked")).toBe("true");
  fireEvent.click(thisServer());
  expect(mine().getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole("textbox", { name: "Host" })).toBeDefined();
});

// M23: creating a server at a connected provider (T-110's endpoints).
const regions = [
  { name: "fsn1", label: "Falkenstein, DE" },
  { name: "hel1", label: "Helsinki, FI" },
];
const sizes = [
  { name: "cpx12", cpus: 1, memoryMb: 2048, diskGb: 40, monthlyPrice: 5.99, currency: "EUR" },
  { name: "cpx22", cpus: 2, memoryMb: 4096, diskGb: 80, monthlyPrice: 7.99, currency: "EUR" },
];

/** The provider's lists, as the API answers them; `fail` refuses the regions. */
function providerLists(fail?: string) {
  get.mockImplementation(async (path: string) => {
    if (fail) return { error: { statusCode: 422, message: fail }, response: { ok: false, status: 422 } };
    if (path.endsWith("/sizes")) return { data: sizes, response: { ok: true, status: 200 } };
    return { data: regions, response: { ok: true, status: 200 } };
  });
}

/** The options of a select, as shown. */
const options = (name: string) =>
  Array.from((screen.getByRole("combobox", { name }) as HTMLSelectElement).options).map((option) => option.textContent);

test("connected providers are offered after a server you have, which stays chosen", () => {
  renderPage({ available: false }, ["hetzner", "digitalocean"]);
  expect(choices()).toEqual(["A server I have", "Create on Hetzner", "Create on DigitalOcean"]);
  expect(mine().getAttribute("aria-checked")).toBe("true");
  expect(screen.getByRole("region", { name: "Where" }).textContent).not.toContain("Settings → Integrations");
  expect(screen.getByText(/A new machine at Hetzner Cloud, from Ubuntu 24.04/)).toBeDefined();
  expect(get).not.toHaveBeenCalled();
  cleanup();
  // Only the providers the team connected.
  renderPage({ available: true }, ["digitalocean"]);
  expect(choices()).toEqual(["This server (where Zillsh runs)", "A server I have", "Create on DigitalOcean"]);
});

test("Create on Hetzner: a name, its regions, then the region's sizes, and Ubuntu 24.04", async () => {
  providerLists();
  renderPage({ available: false }, ["hetzner"]);
  await act(async () => fireEvent.click(screen.getByRole("radio", { name: /Create on Hetzner/ })));
  expect(get).toHaveBeenCalledWith("/teams/{teamId}/integrations/{provider}/regions", {
    params: { path: { teamId: "t1", provider: "hetzner" } },
  });
  // Today's form is gone; no host, user or key to install.
  expect(screen.queryByRole("textbox", { name: "Host" })).toBeNull();
  expect(screen.getByText(/It names the machine and its firewall at Hetzner too/)).toBeDefined();
  expect(options("Region")).toEqual(["Choose a region", "Falkenstein, DE (fsn1)", "Helsinki, FI (hel1)"]);
  expect(options("Size")).toEqual(["Choose a region first"]);
  expect(screen.getByRole("textbox", { name: "Image" })).toHaveProperty("value", "Ubuntu 24.04");
  expect(screen.getByRole("textbox", { name: "Image" })).toHaveProperty("readOnly", true);

  await act(async () => fireEvent.change(screen.getByRole("combobox", { name: "Region" }), { target: { value: "fsn1" } }));
  expect(get).toHaveBeenLastCalledWith("/teams/{teamId}/integrations/{provider}/regions/{region}/sizes", {
    params: { path: { teamId: "t1", provider: "hetzner", region: "fsn1" } },
  });
  expect(options("Size")).toEqual([
    "Choose a size",
    "cpx12: 1 CPU, 2 GB memory, 40 GB disk, €5.99 a month",
    "cpx22: 2 CPUs, 4 GB memory, 80 GB disk, €7.99 a month",
  ]);
  expect(screen.getByText("Sizes with at least 2 GB of memory, cheapest first. Prices without VAT.")).toBeDefined();
  const buttons = screen.getAllByRole("button").map((button) => button.textContent);
  expect(buttons.slice(-2)).toEqual(["Cancel", "Create server"]);
});

test("Create server sends the provider, name, region and size, then opens the server's page", async () => {
  providerLists();
  post.mockResolvedValue({ data: { id: "s7", status: "creating" }, response: { ok: true, status: 201 } });
  renderPage({ available: false }, ["hetzner", "digitalocean"]);
  await act(async () => fireEvent.click(screen.getByRole("radio", { name: /Create on DigitalOcean/ })));
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "web-2" } });
  await act(async () => fireEvent.change(screen.getByRole("combobox", { name: "Region" }), { target: { value: "hel1" } }));
  fireEvent.change(screen.getByRole("combobox", { name: "Size" }), { target: { value: "cpx22" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Create server" })));
  expect(post).toHaveBeenCalledWith("/teams/{teamId}/servers/create", {
    params: { path: { teamId: "t1" } },
    body: { provider: "digitalocean", name: "web-2", region: "hel1", size: "cpx22" },
  });
  // No host key to confirm: Zillsh made it.
  await waitFor(() => expect(router.push).toHaveBeenCalledWith("/teams/t1/servers/s7"));
  expect(screen.queryByRole("button", { name: "Check connection" })).toBeNull();
});

test("the provider's refusals show: of its regions, with where to check the token, and of the creation", async () => {
  providerLists("Hetzner refused the token");
  renderPage({ available: false }, ["hetzner"]);
  await act(async () => fireEvent.click(screen.getByRole("radio", { name: /Create on Hetzner/ })));
  const alert = await screen.findByText(/Hetzner refused the token\. Check the token in/);
  expect(within(alert).getByRole("link", { name: "Settings → Integrations" })).toBeDefined();
  cleanup();

  providerLists();
  post.mockResolvedValue({
    error: { statusCode: 409, message: "A server named web-2 exists already in this team" },
    response: { ok: false, status: 409 },
  });
  renderPage({ available: false }, ["hetzner"]);
  await act(async () => fireEvent.click(screen.getByRole("radio", { name: /Create on Hetzner/ })));
  fireEvent.change(screen.getByRole("textbox", { name: "Name" }), { target: { value: "web-2" } });
  await act(async () => fireEvent.change(screen.getByRole("combobox", { name: "Region" }), { target: { value: "fsn1" } }));
  fireEvent.change(screen.getByRole("combobox", { name: "Size" }), { target: { value: "cpx12" } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Create server" })));
  expect(await screen.findByText("A server named web-2 exists already in this team")).toBeDefined();
  expect(router.push).not.toHaveBeenCalled();
});
