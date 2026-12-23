import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import type { components } from "@/lib/api/schema";
import { domainUrl, InstanceDomains, provenBy, roleOf } from "./instance-domains";

type Domain = components["schemas"]["DomainDto"];
type DomainsRun = components["schemas"]["DomainsRunDto"];

const { get, post, patch, del, refresh } = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  del: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("@/lib/api/client", () => ({ api: { GET: get, POST: post, PATCH: patch, DELETE: del } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh }) }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const now = Date.parse("2026-12-12T12:00:00Z");
const nxdomain =
  "DNS problem: NXDOMAIN looking up A for shop.example.test - check that a DNS record exists for this domain";

type Check = NonNullable<Domain["check"]>;
/** A check without Cloudflare's proxy unless it says so: proxied false, no hint. */
type Fields = Partial<Omit<Domain, "check">> & { check?: (Omit<Check, "proxied" | "hint"> & Partial<Check>) | null };

const domain = (id: string, name: string, { check = null, ...fields }: Fields = {}): Domain => ({
  id,
  instanceId: "k3x9m2pa",
  name,
  main: false,
  redirect: false,
  certificate: "issued",
  certificateExpiresAt: "2027-03-12T10:00:00Z",
  certificateError: null,
  certificateChallenge: "http",
  check: check && { proxied: false, hint: null, ...check },
  checkedAt: null,
  createdAt: "2026-12-12T09:00:00Z",
  ...fields,
});

const rows = [
  domain("d1", "shop.zill.test", {
    main: true,
    check: { result: "points_here", addresses: ["203.0.113.5"], message: null },
    checkedAt: "2026-12-12T11:58:00Z",
  }),
  domain("d2", "www.shop.zill.test"),
  domain("d3", "old.shop.zill.test", {
    redirect: true,
    check: {
      result: "elsewhere",
      addresses: ["198.51.100.7", "198.51.100.8"],
      message: "Another site answers at this domain (HTTP 404).",
    },
    checkedAt: "2026-12-12T09:00:00Z",
  }),
  domain("d4", "shop.example.test", {
    certificate: "failed",
    certificateExpiresAt: null,
    certificateError: `${nxdomain}\nSome challenges have failed.`,
  }),
];
const shop = { id: "k3x9m2pa", name: "shop", serverId: "s1", serverName: "web-1", removing: false, cluster: false, renewCertificates: true };
const inCluster = { ...shop, serverName: "k8s", cluster: true, renewCertificates: false };

function renderTab({
  canChange = true,
  https = true,
  run = null,
  failedStep = null,
  domains = rows,
  instance = shop,
}: { canChange?: boolean; https?: boolean; instance?: typeof shop; run?: DomainsRun | null; failedStep?: string | null; domains?: Domain[] } = {}) {
  return render(
    <InstanceDomains
      teamId="t1"
      instance={instance}
      domains={domains}
      run={run}
      failedStep={failedStep}
      https={https}
      canChange={canChange}
      // Owners and admins open Settings → Integrations; developers don't (as canChange, in this tab).
      canSeeIntegrations={canChange}
      now={now}
    />,
  );
}

const run = (status: DomainsRun["status"], error: string | null = null): DomainsRun => ({
  id: "r9",
  status,
  createdAt: "2026-12-12T11:59:00Z",
  finishedAt: status === "success" || status === "failed" ? "2026-12-12T11:59:05Z" : null,
  error,
});

const table = () => screen.getByRole("table");
const rowOf = (name: string) =>
  within(table())
    .getAllByRole("row")
    .find((row) => within(row).queryByRole("link", { name }) !== null)!;
const path = (domainId: string) => ({ params: { path: { teamId: "t1", instanceId: "k3x9m2pa", domainId } } });

async function openRowMenu(name: string) {
  await act(async () => fireEvent.click(screen.getByRole("button", { name: `Actions for ${name}` })));
  return Array.from(screen.getByRole("menu").querySelectorAll('[role="menuitem"], [role="separator"]')).map(
    (node) => (node.getAttribute("role") === "separator" ? "---" : node.textContent),
  );
}

test("each domain: its link, role, certificate and last DNS check, on one line", () => {
  renderTab();
  const headers = within(table()).getAllByRole("columnheader").map((header) => header.textContent);
  expect(headers).toEqual(["Domain", "Role", "Certificate", "DNS", "Actions"]);

  const main = rowOf("shop.zill.test");
  expect(within(main).getByRole("link", { name: "shop.zill.test" }).getAttribute("href")).toBe("https://shop.zill.test");
  expect(main.textContent).toContain("Main");
  expect(main.textContent).toContain("Expires Mar 12, 2027");
  expect(main.textContent).toContain("Points here");
  expect(main.textContent).toContain("203.0.113.5");
  expect(main.textContent).toContain("checked 2 min ago");

  expect(rowOf("www.shop.zill.test").textContent).toContain("Serves");
  expect(rowOf("www.shop.zill.test").textContent).toContain("Not checked");

  const old = rowOf("old.shop.zill.test");
  expect(old.textContent).toContain("Redirects to the main domain");
  expect(old.textContent).toContain("Doesn't reach this instance");
  expect(old.textContent).toContain("198.51.100.7, 198.51.100.8");
  expect(old.textContent).toContain("checked 3 h ago");

  // A failed certificate: served over HTTP, its error's first line, and Check DNS beside it.
  const failed = rowOf("shop.example.test");
  expect(within(failed).getByRole("link", { name: "shop.example.test" }).getAttribute("href")).toBe(
    "http://shop.example.test",
  );
  expect(failed.textContent).toContain(`Failed${nxdomain}`);
  expect(failed.textContent).not.toContain("Some challenges have failed.");
  expect(within(failed).getByRole("button", { name: "Check DNS" })).toBeDefined();
  // One line: nothing stacks.
  expect(table().querySelector(".flex-col")).toBeNull();
  expect(screen.getByRole("button", { name: "Add domain" })).toBeDefined();
});

test("roles, links and words for each state", () => {
  expect(roleOf({ main: true, redirect: false })).toBe("Main");
  expect(roleOf({ main: false, redirect: false })).toBe("Serves");
  expect(roleOf({ main: false, redirect: true })).toBe("Redirects to the main domain");
  expect(domainUrl({ name: "a.test", certificate: "issued" })).toBe("https://a.test");
  expect(domainUrl({ name: "a.test", certificate: "none" })).toBe("http://a.test");
  expect(domainUrl({ name: "a.test", certificate: "failed" })).toBe("http://a.test");
});

test("an expiry less than 14 days away, a failed renewal and no certificate read as such", async () => {
  renderTab({
    domains: [
      domain("d1", "shop.zill.test", { main: true, certificateExpiresAt: "2026-12-20T00:00:00Z" }),
      domain("d2", "www.shop.zill.test", { certificateError: "Too many certificates already issued" }),
      domain("d3", "new.shop.zill.test", { certificate: "none", certificateExpiresAt: null }),
      domain("d4", "gone.shop.zill.test", {
        check: { result: "not_found", addresses: [], message: "No address in DNS for gone.shop.zill.test." },
        checkedAt: "2026-12-12T11:00:00Z",
      }),
      domain("d5", "late.shop.zill.test", {
        check: { result: "error", addresses: ["203.0.113.5"], message: "No answer on port 80 in 10 seconds." },
        checkedAt: "2026-12-12T11:00:00Z",
      }),
    ],
  });
  const expiring = rowOf("shop.zill.test").querySelector("[data-status]")!;
  expect(expiring.textContent).toBe("Expires Dec 20, 2026");
  expect(expiring.className).toContain("text-status-warning-text");
  const renewal = rowOf("www.shop.zill.test");
  expect(renewal.textContent).toContain("Renewal failedExpires Mar 12, 2027");
  await act(async () => fireEvent.click(within(renewal).getByRole("button", { name: "Certificate error of www.shop.zill.test" })));
  expect(screen.getByRole("dialog").textContent).toBe("Too many certificates already issued");
  expect(rowOf("new.shop.zill.test").textContent).toContain("None");
  expect(rowOf("gone.shop.zill.test").textContent).toContain("Not found in DNS");
  expect(rowOf("late.shop.zill.test").textContent).toContain("Check failedNo answer on port 80 in 10 seconds.");
});

// T-104's two hints, exactly.
const covered =
  "The team's Cloudflare token can edit this domain's zone: its certificate comes through Cloudflare's DNS at the next domains run.";
const uncovered =
  'Set this record to "DNS only" in Cloudflare until its certificate is issued, or add a Cloudflare token that can edit its zone in Settings → Integrations.';

const behindProxy = [
  domain("d1", "shop.cf.zill.test", {
    main: true,
    certificateChallenge: "cloudflare",
    check: { result: "points_here", addresses: ["104.16.132.229", "104.16.133.229"], message: null, proxied: true },
    checkedAt: "2026-12-12T11:58:00Z",
  }),
  domain("d2", "www.cf.zill.test", {
    certificate: "none",
    certificateExpiresAt: null,
    certificateChallenge: null,
    check: {
      result: "behind_cloudflare",
      addresses: ["104.16.132.229"],
      message: "Another site answers at this domain (HTTP 526).",
      proxied: true,
      hint: covered,
    },
    checkedAt: "2026-12-12T11:58:00Z",
  }),
  domain("d3", "blog.acme.test", {
    certificate: "failed",
    certificateExpiresAt: null,
    certificateChallenge: null,
    certificateError: "Timeout during connect (likely firewall problem)",
    check: {
      result: "behind_cloudflare",
      addresses: ["172.67.1.1", "2606:4700::6810:84e5"],
      message: "No answer on port 80 in 10 seconds.",
      proxied: true,
      hint: uncovered,
    },
    checkedAt: "2026-12-12T11:00:00Z",
  }),
  domain("d4", "old.acme.test"),
  domain("d5", "late.cf.zill.test", {
    certificateChallenge: "cloudflare",
    certificateError: "DNS problem: NXDOMAIN looking up TXT for _acme-challenge.late.cf.zill.test",
  }),
];

/** Opens a proxied domain's Next step and returns its popover. */
async function nextStep(name: string) {
  await act(async () => fireEvent.click(within(rowOf(name)).getByRole("button", { name: `Next step for ${name}` })));
  return screen.getByRole("dialog", { name: `Next step for ${name}` });
}

test("a certificate proven through Cloudflare's DNS says so; one proven over HTTP says nothing more", () => {
  renderTab({ domains: behindProxy });
  expect(rowOf("shop.cf.zill.test").textContent).toContain("Expires Mar 12, 2027via Cloudflare DNS");
  expect(rowOf("late.cf.zill.test").textContent).toContain("Renewal failedExpires Mar 12, 2027via Cloudflare DNS");
  expect(rowOf("old.acme.test").textContent).toContain("Expires Mar 12, 2027");
  expect(rowOf("old.acme.test").textContent).not.toContain("via");
  expect(rowOf("www.cf.zill.test").textContent).not.toContain("via");
  expect(provenBy({ certificateChallenge: "cloudflare" })).toBe("via Cloudflare DNS");
  expect(provenBy({ certificateChallenge: "http" })).toBeNull();
  expect(provenBy({ certificateChallenge: null })).toBeNull();
});

test('"Points here" through the proxy says so; "Behind Cloudflare\'s proxy" shows the addresses, and its hint as the next step', async () => {
  renderTab({ domains: behindProxy });
  const main = rowOf("shop.cf.zill.test");
  expect(main.textContent).toContain("Points here (through Cloudflare)104.16.132.229, 104.16.133.229checked 2 min ago");
  expect(within(main).queryByRole("button", { name: /^Next step/ })).toBeNull();

  const proxied = rowOf("www.cf.zill.test");
  expect(proxied.textContent).toContain("Behind Cloudflare's proxy104.16.132.229Next stepchecked 2 min ago");
  // Something to do: a warning, with the attention glyph, never color alone.
  const pill = proxied.querySelectorAll("[data-status]")[1] as HTMLElement;
  expect(pill.textContent).toBe("Behind Cloudflare's proxy");
  expect(pill.className).toContain("text-status-warning-text");
  expect(pill.querySelector("svg")!.getAttribute("data-shape")).toBe("attention");

  const hint = await nextStep("www.cf.zill.test");
  expect(Array.from(hint.querySelectorAll("p")).map((p) => p.textContent)).toEqual([
    covered,
    "Another site answers at this domain (HTTP 526).",
  ]);
  // The covered hint names no place to go.
  expect(within(hint).queryByRole("link")).toBeNull();
  expect(rowOf("blog.acme.test").textContent).toContain("172.67.1.1, 2606:4700::6810:84e5");
});

test("a hint's Settings → Integrations links there for owners and admins, and is the same sentence as text for developers", async () => {
  renderTab({ domains: behindProxy });
  let hint = await nextStep("blog.acme.test");
  expect(hint.querySelector("p")!.textContent).toBe(uncovered);
  expect(within(hint).getByRole("link", { name: "Settings → Integrations" }).getAttribute("href")).toBe(
    "/teams/t1/settings/integrations",
  );
  cleanup();

  renderTab({ domains: behindProxy, canChange: false });
  hint = await nextStep("blog.acme.test");
  expect(hint.querySelector("p")!.textContent).toBe(uncovered);
  expect(within(hint).queryByRole("link")).toBeNull();
});

test("without certificates there is no certificate column and nothing to renew", async () => {
  renderTab({ https: false });
  const headers = within(table()).getAllByRole("columnheader").map((header) => header.textContent);
  expect(headers).toEqual(["Domain", "Role", "DNS", "Actions"]);
  expect(await openRowMenu("www.shop.zill.test")).toEqual([
    "Make main",
    "Redirect to the main domain",
    "Check DNS",
    "---",
    "Remove…",
  ]);
});

test("a row's menu, by role: the main domain can't redirect or be removed", async () => {
  renderTab();
  expect(await openRowMenu("shop.zill.test")).toEqual(["Renew certificate", "Check DNS"]);
  await act(async () => fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" }));
  expect(await openRowMenu("old.shop.zill.test")).toEqual([
    "Make main",
    "Serve Odoo instead",
    "Renew certificate",
    "Check DNS",
    "---",
    "Remove…",
  ]);
  expect(screen.getByRole("menuitem", { name: "Remove…" }).hasAttribute("data-destructive")).toBe(true);
  await act(async () => fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" }));
  expect(await openRowMenu("shop.example.test")).toEqual([
    "Make main",
    "Redirect to the main domain",
    "Get certificate",
    "Check DNS",
    "---",
    "Remove…",
  ]);
});

test("a developer adds and changes nothing, but may check DNS", async () => {
  renderTab({ canChange: false });
  expect(screen.queryByRole("button", { name: "Add domain" })).toBeNull();
  expect(await openRowMenu("www.shop.zill.test")).toEqual(["Check DNS"]);
  await act(async () => fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" }));
  expect(await openRowMenu("shop.zill.test")).toEqual(["Check DNS"]);
});

test("Add domain sends its name, lower-cased, and the redirect; then the page reloads", async () => {
  post.mockResolvedValue({
    data: { domain: domain("d9", "blog.shop.zill.test", { redirect: true, certificate: "none" }), runId: "r10" },
    response: { ok: true, status: 201 },
  });
  renderTab();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add domain" })));
  const dialog = screen.getByRole("dialog", { name: "Add a domain to shop" });
  expect(dialog.textContent).toContain("Point its DNS to web-1 first, so Let's Encrypt can check it.");
  expect(dialog.textContent).toContain("On: it sends visitors to shop.zill.test, with the same path.");
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Domain" }), { target: { value: " Blog.Shop.zill.test " } });
  fireEvent.click(within(dialog).getByRole("switch", { name: "Redirect to the main domain" }));
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Add domain" })));
  expect(post).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/domains", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } },
    body: { name: "blog.shop.zill.test", redirect: true },
  });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(refresh).toHaveBeenCalled();
});

test("Add domain shows a taken name under the field, and the limit over the form", async () => {
  renderTab();
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add domain" })));
  const dialog = screen.getByRole("dialog", { name: "Add a domain to shop" });
  const field = within(dialog).getByRole("textbox", { name: "Domain" });

  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Add domain" })));
  expect(post).not.toHaveBeenCalled();
  expect(field.getAttribute("aria-invalid")).toBe("true");
  expect(dialog.textContent).toContain("Type the domain, such as www.shop.example.com.");

  post.mockResolvedValueOnce({
    error: { statusCode: 409, message: "www.acme.test is already a domain of another instance" },
    response: { ok: false, status: 409 },
  });
  fireEvent.change(field, { target: { value: "www.acme.test" } });
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Add domain" })));
  expect(field.getAttribute("aria-invalid")).toBe("true");
  expect(dialog.textContent).toContain("www.acme.test is already a domain of another instance");

  post.mockResolvedValueOnce({
    error: { statusCode: 409, message: "An instance has at most 20 domains: remove one first" },
    response: { ok: false, status: 409 },
  });
  fireEvent.change(field, { target: { value: "www.acme2.test" } });
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Add domain" })));
  expect(field.getAttribute("aria-invalid")).toBeNull();
  expect(within(dialog).getByRole("alert").textContent).toBe("An instance has at most 20 domains: remove one first");
});

test("Make main, Redirect and Serve Odoo instead send what changes", async () => {
  patch.mockResolvedValue({ data: { domain: rows[1], runId: "r11" }, response: { ok: true, status: 200 } });
  renderTab();
  await openRowMenu("www.shop.zill.test");
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Make main" })));
  expect(patch).toHaveBeenLastCalledWith("/teams/{teamId}/instances/{instanceId}/domains/{domainId}", {
    ...path("d2"),
    body: { main: true },
  });
  await openRowMenu("www.shop.zill.test");
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Redirect to the main domain" })));
  expect(patch).toHaveBeenLastCalledWith("/teams/{teamId}/instances/{instanceId}/domains/{domainId}", {
    ...path("d2"),
    body: { redirect: true },
  });
  await openRowMenu("old.shop.zill.test");
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Serve Odoo instead" })));
  expect(patch).toHaveBeenLastCalledWith("/teams/{teamId}/instances/{instanceId}/domains/{domainId}", {
    ...path("d3"),
    body: { redirect: false },
  });
  expect(refresh).toHaveBeenCalledTimes(3);
});

test("a refused change shows the API's message, as it is", async () => {
  patch.mockResolvedValue({
    error: { statusCode: 409, code: "busy", message: "Something is running on this instance: change its domains once it finishes" },
    response: { ok: false, status: 409 },
  });
  renderTab();
  await openRowMenu("www.shop.zill.test");
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Make main" })));
  expect(screen.getByRole("alert").textContent).toBe(
    "Something is running on this instance: change its domains once it finishes",
  );
});

test("Renew certificate, and Get certificate for a domain without one, queue a renewal", async () => {
  post.mockResolvedValue({ data: { runId: "r12" }, response: { ok: true, status: 202 } });
  renderTab();
  await openRowMenu("shop.example.test");
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Get certificate" })));
  expect(post).toHaveBeenLastCalledWith("/teams/{teamId}/instances/{instanceId}/domains/{domainId}/renew", path("d4"));
  await openRowMenu("shop.zill.test");
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Renew certificate" })));
  expect(post).toHaveBeenLastCalledWith("/teams/{teamId}/instances/{instanceId}/domains/{domainId}/renew", path("d1"));
});

test("Remove asks first, then removes", async () => {
  del.mockResolvedValue({ data: { runId: "r13" }, response: { ok: true, status: 200 } });
  renderTab();
  await openRowMenu("old.shop.zill.test");
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Remove…" })));
  const confirm = screen.getByRole("alertdialog", { name: "Remove old.shop.zill.test?" });
  expect(confirm.textContent).toContain("shop stops answering at old.shop.zill.test, and its certificate is deleted");
  expect(del).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(within(confirm).getByRole("button", { name: "Remove domain" })));
  expect(del).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/domains/{domainId}", path("d3"));
  expect(refresh).toHaveBeenCalled();
});

test("before the database exists, a change says the creating update applies it", async () => {
  patch.mockResolvedValue({ data: { domain: rows[1], runId: null }, response: { ok: true, status: 200 } });
  renderTab();
  await openRowMenu("www.shop.zill.test");
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Make main" })));
  expect(screen.getByRole("status").textContent).toBe(
    "www.shop.zill.test is the main domain now. The update that creates the instance's database applies it.",
  );
});

test("Check DNS says Checking until it answers, then shows the answer, from the menu or beside a failed certificate", async () => {
  let answer!: (value: unknown) => void;
  post.mockReturnValue(new Promise((resolve) => (answer = resolve)));
  renderTab();
  const failed = rowOf("shop.example.test");
  await act(async () => fireEvent.click(within(failed).getByRole("button", { name: "Check DNS" })));
  expect(post).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/domains/{domainId}/check", path("d4"));
  expect(within(failed).getByRole("button", { name: "Checking…" })).toHaveProperty("disabled", true);
  expect(failed.textContent).toContain("Checking…");

  await act(async () =>
    answer({
      data: domain("d4", "shop.example.test", {
        certificate: "failed",
        certificateError: nxdomain,
        check: { result: "not_found", addresses: [], message: "No address in DNS for shop.example.test." },
        checkedAt: "2026-12-12T12:00:01Z",
      }),
      response: { ok: true, status: 200 },
    }),
  );
  expect(failed.textContent).toContain("Not found in DNS");
  expect(failed.textContent).toContain("checked just now");
  expect(within(failed).getByRole("button", { name: "Check DNS" })).toHaveProperty("disabled", false);
  expect(refresh).toHaveBeenCalled();

  post.mockResolvedValue({
    data: domain("d2", "www.shop.zill.test", {
      check: { result: "points_here", addresses: ["203.0.113.5"], message: null },
      checkedAt: "2026-12-12T12:00:02Z",
    }),
    response: { ok: true, status: 200 },
  });
  await openRowMenu("www.shop.zill.test");
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Check DNS" })));
  expect(rowOf("www.shop.zill.test").textContent).toContain("Points here");
});

test("while a domains run is going: its status and log, and changes wait for it; Check DNS doesn't", async () => {
  get.mockResolvedValue({
    data: { id: "r9", playbook: "instance_domains", status: "running", log: "TASK [Write the site]\n", logLength: 22 },
    response: { ok: true, status: 200 },
  });
  renderTab({ run: run("running") });
  const status = document.querySelector<HTMLElement>("[data-domains-run]")!;
  expect(status.getAttribute("role")).toBe("status");
  expect(status.textContent).toContain("Applying");
  expect(screen.getByRole("button", { name: "Add domain" })).toHaveProperty("disabled", true);
  await openRowMenu("www.shop.zill.test");
  const disabled = (name: string) => screen.getByRole("menuitem", { name }).hasAttribute("data-disabled");
  expect(["Make main", "Redirect to the main domain", "Renew certificate", "Check DNS", "Remove…"].map(disabled)).toEqual([
    true,
    true,
    true,
    false,
    true,
  ]);
  await act(async () => fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" }));
  await act(async () => fireEvent.click(within(status).getByRole("button", { name: "Show the log" })));
  expect((await screen.findByLabelText("Log of the domains run")).textContent).toContain("TASK [Write the site]");
  expect(get).toHaveBeenCalledWith("/teams/{teamId}/servers/{serverId}/runs/{runId}", {
    params: { path: { teamId: "t1", serverId: "s1", runId: "r9" }, query: { logOffset: 0 } },
  });
});

test("a queued run says Queued", () => {
  get.mockReturnValue(new Promise(() => {}));
  renderTab({ run: run("queued") });
  expect(document.querySelector("[data-domains-run]")!.textContent).toContain("Queued");
});

test("a failed run shows the banner with its step and error; Retry applies the domains again", async () => {
  post.mockResolvedValue({ data: { runId: "r14" }, response: { ok: true, status: 202 } });
  renderTab({ run: run("failed", "nginx: [emerg] host not found\nnginx: configuration file test failed"), failedStep: "Check the Nginx configuration" });
  const banner = screen.getByRole("region", { name: "The last domains run failed" });
  expect(banner.textContent).toContain("at Check the Nginx configuration");
  expect(banner.textContent).toContain("nginx: [emerg] host not found");
  expect(banner.textContent).not.toContain("configuration file test failed");
  await act(async () => fireEvent.click(within(banner).getByRole("button", { name: "Retry" })));
  expect(post).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/domains/apply", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } },
  });
  expect(refresh).toHaveBeenCalled();
});

test("Retry for every failed run, with or without Let's Encrypt or a missing certificate; not for a developer", async () => {
  post.mockResolvedValue({ data: { runId: "r15" }, response: { ok: true, status: 202 } });
  const failed = run("failed", "Zillsh could not run the playbook: the server is unreachable");
  const banner = () => screen.getByRole("region", { name: "The last domains run failed" });
  renderTab({ run: failed, domains: rows.slice(0, 3), https: false });
  await act(async () => fireEvent.click(within(banner()).getByRole("button", { name: "Retry" })));
  expect(post).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/domains/apply", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } },
  });
  cleanup();
  renderTab({ run: failed, canChange: false });
  expect(banner().textContent).toContain("the server is unreachable");
  expect(within(banner()).queryByRole("button")).toBeNull();
});

/** cert-manager's words on a proof still pending, up to the API's 500 characters. */
const waitingFor = `Waiting for HTTP-01 challenge propagation: failed to perform self check GET request 'http://late.zill.test/.well-known/acme-challenge/${"x".repeat(300)}': no such host`;
const clusterRows = [
  domain("d1", "shop.zill.test", { main: true }),
  domain("d2", "late.zill.test", { certificate: "failed", certificateExpiresAt: null, certificateError: waitingFor }),
  domain("d3", "refused.zill.test", { certificate: "failed", certificateExpiresAt: null, certificateError: "acme: forbidden" }),
];

test("in the cluster: a certificate still pending is Waiting, a refused one Failed, each with all of its error and what comes next", async () => {
  renderTab({ instance: inCluster, domains: clusterRows });
  expect(screen.getByText(/cert-manager gets and renews their certificates: a missing one comes by itself/)).toBeDefined();

  expect(rowOf("late.zill.test").querySelector("[data-status]")!.textContent).toBe("Waiting");
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Certificate error of late.zill.test" })));
  let why = screen.getByRole("dialog", { name: "Certificate error of late.zill.test" });
  expect(why.textContent).toContain(waitingFor);
  expect(why.textContent).toContain("comes by itself once the domain's DNS is right");
  cleanup();

  renderTab({ instance: inCluster, domains: clusterRows });
  expect(rowOf("refused.zill.test").querySelector("[data-status]")!.textContent).toBe("Failed");
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Certificate error of refused.zill.test" })));
  why = screen.getByRole("dialog", { name: "Certificate error of refused.zill.test" });
  expect(why.textContent).toContain("Get certificate, in the row's menu, asks at once.");
});

test("in the cluster: nothing to renew once issued, and no server or Let's Encrypt in its words", async () => {
  renderTab({ instance: inCluster, domains: clusterRows });
  expect(await openRowMenu("shop.zill.test")).toEqual(["Check DNS"]);
  await act(async () => fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" }));
  expect(await openRowMenu("late.zill.test")).toContain("Get certificate");
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Remove…" })));
  expect(screen.getByRole("alertdialog").textContent).toContain("and its certificate is deleted. Its DNS records stay");
  cleanup();

  renderTab({ instance: inCluster, domains: clusterRows });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Add domain" })));
  const dialog = screen.getByRole("dialog", { name: "Add a domain to shop" });
  expect(dialog.textContent).toContain("Point its DNS to the cluster's Ingress controller first, so cert-manager can get its certificate.");
  expect(document.body.textContent).not.toMatch(/Let's Encrypt|\bserver\b/);
});
