import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { ServerView } from "./server-view";

const { get, post, patch } = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), patch: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { GET: get, POST: post, PATCH: patch } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }) }));
// The charts have tests of their own (metrics.test.tsx).
vi.mock("@/components/metrics", () => ({ ServerMetrics: () => null }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

const summary = { id: "r1", playbook: "server_bootstrap", createdAt: "", startedAt: null, finishedAt: null };
const server = {
  id: "s1",
  name: "web-1",
  kind: "ssh" as const,
  host: "testserver",
  port: 22,
  user: "ubuntu",
  createdAt: "",
  publicKey: "ssh-ed25519 AAAA zill",
  thisServer: false,
  hostKeyFingerprint: "SHA256:abc",
  provider: null,
  providerId: null,
  region: null,
  size: null,
};
const ready = {
  ...server,
  status: "ready" as const,
  facts: { ubuntuVersion: "24.04", postgresVersion: "16", nginxVersion: "1.24.0", uvVersion: "0.13.13" },
  latestRun: { ...summary, status: "success" as const },
};

test("a developer sees the status, facts and log, but no controls", () => {
  render(
    <ServerView
      team={{ id: "t1" }}
      initialServer={ready}
      initialRun={{ ...ready.latestRun, log: "PLAY RECAP\n", logLength: 11 }}
      canManage={false}
    />,
  );

  expect(screen.getByText("Ready")).toBeDefined();
  expect(screen.getByText("24.04")).toBeDefined();
  expect(screen.getByLabelText("Run log").textContent).toBe("PLAY RECAP\n");
  expect(screen.queryByRole("button", { name: /Bootstrap|Delete|Check connection/ })).toBeNull();
});

test("while a run is active it asks every 2 seconds, appends only new lines, and stops at the end", async () => {
  vi.useFakeTimers();
  const running = { ...summary, status: "running" as const };
  get.mockImplementation(async (path: string, { params }: { params: { query?: { logOffset: number } } }) => {
    if (path.endsWith("{runId}")) {
      const done = params.query?.logOffset === 7;
      return {
        data: { ...running, status: done ? "success" : "running", log: "line 2\n", logLength: 14 },
      };
    }
    return { data: { ...ready, latestRun: { ...running, status: "success" } } };
  });

  render(
    <ServerView
      team={{ id: "t1" }}
      initialServer={{ ...server, status: "bootstrapping", facts: null, latestRun: running }}
      initialRun={{ ...running, log: "line 1\n", logLength: 7 }}
      canManage
    />,
  );
  expect(get).not.toHaveBeenCalled();

  await act(() => vi.advanceTimersByTimeAsync(2000));

  expect(get).toHaveBeenCalledWith("/teams/{teamId}/servers/{serverId}/runs/{runId}", {
    params: { path: { teamId: "t1", serverId: "s1", runId: "r1" }, query: { logOffset: 7 } },
  });
  expect(screen.getByLabelText("Run log").textContent).toBe("line 1\nline 2\n");
  expect(screen.getByText("Ready")).toBeDefined();

  get.mockClear();
  await act(() => vi.advanceTimersByTimeAsync(6000));
  expect(get).not.toHaveBeenCalled();
});

test("an owner bootstraps again from the page header; deleting is in its ⋯ menu and the danger zone", async () => {
  render(
    <ServerView
      team={{ id: "t1" }}
      initialServer={ready}
      initialRun={{ ...ready.latestRun, log: "PLAY RECAP\n", logLength: 11 }}
      canManage
    />,
  );

  const primary = document.querySelectorAll("[data-primary-action]");
  expect(Array.from(primary).map((button) => button.textContent)).toEqual(["Bootstrap again"]);
  expect(screen.getByRole("navigation", { name: "Breadcrumb" }).textContent).toBe("Servers/web-1");
  // The page header: its name is the page's one heading, its SSH address a property.
  expect(screen.getAllByRole("heading", { level: 1 }).map((heading) => heading.textContent)).toEqual(["web-1"]);
  const header = document.querySelector("[data-page-header]") as HTMLElement;
  expect(header.contains(primary[0])).toBe(true);
  expect(within(header).getByRole("definition").textContent).toBe("ubuntu@testserver:22");

  await act(async () => fireEvent.click(screen.getByRole("button", { name: "More actions" })));
  expect(screen.getByRole("menuitem", { name: "Delete server…" }).hasAttribute("data-destructive")).toBe(true);

  const zone = screen.getByRole("region", { name: "Danger zone" });
  expect(zone.textContent).toContain("Delete server…");
});

test("the server Zillsh runs on says so, and that the installer installed its key", () => {
  render(
    <ServerView
      team={{ id: "t1" }}
      initialServer={{ ...ready, host: "host.docker.internal", user: "root", thisServer: true }}
      initialRun={{ ...ready.latestRun, log: "PLAY RECAP\n", logLength: 11 }}
      canManage
    />,
  );

  // Properties, spaced apart: where it is, and as whom.
  const header = document.querySelector("[data-page-header]") as HTMLElement;
  expect(within(header).getAllByRole("definition").map((value) => value.textContent)).toEqual([
    "This server (where Zillsh runs)",
    "root",
  ]);
  expect(screen.queryByText(/root@host\.docker\.internal/)).toBeNull();
  expect(screen.getByText("Trusted host key:", { exact: false }).textContent).toBe("Trusted host key: SHA256:abc");
  expect(screen.getByRole("textbox", { name: "Zillsh's public key" })).toHaveProperty("readOnly", true);
  expect(screen.getByText("Zillsh's installer installed this key on the machine Zillsh runs on.")).toBeDefined();
  expect(screen.queryByRole("textbox", { name: "Command that installs it" })).toBeNull();
  expect(screen.queryByText(/Run the command on/)).toBeNull();
});

const k8s = {
  ...server,
  name: "k8s",
  kind: "cluster" as const,
  host: null,
  port: null,
  user: null,
  publicKey: null,
  hostKeyFingerprint: null,
  status: "ready" as const,
  facts: { kubernetesVersion: "1.37.4", cloudnativepgVersion: "1.27.0", postgresVersion: "17.7", fileLocks: "ok" as const },
  latestRun: { ...summary, playbook: "cluster_check", status: "success" as const },
};

test("the cluster: its facts, Check again, and nothing of an address, a key or SSH", async () => {
  post.mockResolvedValue({ data: k8s.latestRun, response: { ok: true, status: 202 } });
  render(<ServerView team={{ id: "t1" }} initialServer={k8s} initialRun={{ ...k8s.latestRun, log: "", logLength: 0 }} canManage />);
  const header = document.querySelector("[data-page-header]") as HTMLElement;
  expect(within(header).getAllByRole("definition").map((value) => value.textContent)).toEqual(["The cluster Zillsh runs in"]);
  expect(within(header).getByText("Preview")).toBeDefined();
  expect(screen.getAllByRole("term").map((term) => term.textContent)).toEqual(
    expect.arrayContaining(["Kubernetes", "CloudNativePG", "PostgreSQL", "File locks"]),
  );
  expect(screen.queryByText("Ubuntu")).toBeNull();
  expect(document.body.textContent).not.toMatch(/null|SSH|key|unknown|Bootstrap/);
  expect(screen.getByRole("region", { name: "Danger zone" }).textContent).toContain("Remove cluster…");
  await act(async () => fireEvent.click(within(header).getByRole("button", { name: "Check again" })));
  expect(post).toHaveBeenCalledWith("/teams/{teamId}/servers/{serverId}/bootstrap", expect.anything());
});

test.each([
  ["ok", /^Work between pods$/],
  ["slow", /slowly: "Log in as…" can take longer/],
  ["failed", /^Don't work on its storage, so "Log in as…" is off/],
  [undefined, /^Not known, so "Log in as…" is off/],
] as const)("the cluster's file locks, %s, and what that means for login links", (fileLocks, words) => {
  render(<ServerView team={{ id: "t1" }} initialServer={{ ...k8s, facts: { ...k8s.facts, fileLocks } }} initialRun={null} canManage />);
  expect(screen.getByText("File locks").nextElementSibling!.textContent).toMatch(words);
});

test("a failed check of the cluster: a banner with what is missing, and Retry", () => {
  const log = "Zillsh: 1 thing to put right, then check again: 1. No Ingress class";
  render(
    <ServerView
      team={{ id: "t1" }}
      initialServer={{ ...k8s, status: "unreachable", facts: null, latestRun: { ...k8s.latestRun, status: "failed" } }}
      initialRun={{ ...k8s.latestRun, status: "failed", log, logLength: log.length }}
      canManage
    />,
  );
  const banner = screen.getByRole("region", { name: "The last check failed" });
  expect(banner.textContent).toContain("No Ingress class");
  expect(within(banner).getByRole("button")).toBeDefined();
});

const unreachable = {
  ...server,
  status: "unreachable" as const,
  facts: null,
  latestRun: { ...summary, status: "failed" as const },
};
const failedLog = [
  "TASK [Gathering Facts] ****",
  'fatal: [testserver]: UNREACHABLE! => {"changed": false, "msg": "Failed to connect to the host via ssh: Permission denied (publickey).", "unreachable": true}',
  "PLAY RECAP ****",
].join("\n");

test("a failed bootstrap: a banner with its step and error, and Retry, which bootstraps again", async () => {
  post.mockResolvedValue({
    data: { ...summary, status: "queued", log: "", logLength: 0 },
    response: { ok: true, status: 202 },
  });
  render(
    <ServerView
      team={{ id: "t1" }}
      initialServer={unreachable}
      initialRun={{ ...unreachable.latestRun, log: failedLog, logLength: failedLog.length }}
      canManage
    />,
  );
  const banner = screen.getByRole("region", { name: "The last bootstrap failed" });
  expect(banner.textContent).toContain("at Gathering Facts");
  expect(banner.textContent).toContain("Failed to connect to the host via ssh: Permission denied (publickey).");
  await act(async () => fireEvent.click(within(banner).getByRole("button", { name: "Retry" })));
  expect(post).toHaveBeenCalledWith("/teams/{teamId}/servers/{serverId}/bootstrap", {
    params: { path: { teamId: "t1", serverId: "s1" } },
    body: {},
  });
  // Bootstrapping again: the banner goes.
  expect(screen.queryByRole("region", { name: "The last bootstrap failed" })).toBeNull();
});

test("a developer sees the failed bootstrap's banner without Retry", () => {
  render(
    <ServerView
      team={{ id: "t1" }}
      initialServer={unreachable}
      initialRun={{ ...unreachable.latestRun, log: failedLog, logLength: failedLog.length }}
      canManage={false}
    />,
  );
  const banner = screen.getByRole("region", { name: "The last bootstrap failed" });
  expect(within(banner).queryByRole("button")).toBeNull();
});

test("Edit sends only what changed; a new host warns first, then the steps of a new server follow", async () => {
  render(
    <ServerView
      team={{ id: "t1" }}
      initialServer={unreachable}
      initialRun={{ ...unreachable.latestRun, log: failedLog, logLength: failedLog.length }}
      canManage
    />,
  );
  const actions = Array.from(document.querySelectorAll("[data-page-actions] > *")).map(
    (node) => node.getAttribute("aria-label") ?? node.textContent,
  );
  expect(actions).toEqual(["Edit", "Bootstrap again", "More actions"]);

  // The name alone: no warning, only the name sent.
  patch.mockResolvedValueOnce({ data: { ...unreachable, name: "web-2" }, response: { ok: true, status: 200 } });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Edit" })));
  let dialog = screen.getByRole("dialog", { name: "Edit web-1" });
  expect(within(dialog).getByRole("button", { name: "Save" })).toHaveProperty("disabled", true);
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Name" }), { target: { value: "web-2" } });
  expect(within(dialog).queryByRole("status")).toBeNull();
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Save" })));
  expect(patch).toHaveBeenCalledWith("/teams/{teamId}/servers/{serverId}", {
    params: { path: { teamId: "t1", serverId: "s1" } },
    body: { name: "web-2" },
  });
  expect(screen.getAllByRole("heading", { level: 1 }).map((heading) => heading.textContent)).toEqual(["web-2"]);
  expect(screen.getByText("web-2 is saved.")).toBeDefined();

  // A new host: both warnings before saving; after it, New and the connection steps, without the banner.
  patch.mockResolvedValueOnce({
    data: { ...unreachable, name: "web-2", host: "10.0.0.9", status: "new", hostKeyFingerprint: null },
    response: { ok: true, status: 200 },
  });
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Edit" })));
  dialog = screen.getByRole("dialog", { name: "Edit web-2" });
  fireEvent.change(within(dialog).getByRole("textbox", { name: "Host" }), { target: { value: "10.0.0.9" } });
  expect(within(dialog).getByRole("status").textContent).toBe(
    "Zillsh will ask you to confirm the new host key, then bootstrap again.Each instance's domain must point to the new address in DNS.",
  );
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Save" })));
  expect(patch).toHaveBeenLastCalledWith("/teams/{teamId}/servers/{serverId}", {
    params: { path: { teamId: "t1", serverId: "s1" } },
    body: { host: "10.0.0.9" },
  });
  expect(screen.getByText("New")).toBeDefined();
  expect(screen.getByRole("button", { name: "Check connection" })).toBeDefined();
  expect(screen.getByText("The host key is not confirmed yet.")).toBeDefined();
  expect(screen.queryByRole("region", { name: "The last bootstrap failed" })).toBeNull();
  expect(screen.getByText(/Check the connection below to confirm its new host key/)).toBeDefined();
});

test("a new port or user warns without DNS; a 409 shows its message in the dialog", async () => {
  patch.mockResolvedValue({
    error: { statusCode: 409, message: "Wait for the current run to finish." },
    response: { ok: false, status: 409 },
  });
  render(
    <ServerView
      team={{ id: "t1" }}
      initialServer={ready}
      initialRun={{ ...ready.latestRun, log: "PLAY RECAP\n", logLength: 11 }}
      canManage
    />,
  );
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Edit" })));
  const dialog = screen.getByRole("dialog", { name: "Edit web-1" });
  fireEvent.change(within(dialog).getByRole("spinbutton", { name: "SSH port" }), { target: { value: "2222" } });
  fireEvent.change(within(dialog).getByRole("textbox", { name: "SSH user" }), { target: { value: "deploy" } });
  expect(within(dialog).getByRole("status").textContent).toBe(
    "Zillsh will ask you to confirm the new host key, then bootstrap again.",
  );
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Save" })));
  expect(patch).toHaveBeenCalledWith("/teams/{teamId}/servers/{serverId}", {
    params: { path: { teamId: "t1", serverId: "s1" } },
    body: { port: 2222, user: "deploy" },
  });
  expect(within(dialog).getByRole("alert").textContent).toBe("Wait for the current run to finish.");
});

test("This server edits only its name", async () => {
  render(
    <ServerView
      team={{ id: "t1" }}
      initialServer={{ ...ready, host: "host.docker.internal", user: "root", thisServer: true }}
      initialRun={{ ...ready.latestRun, log: "PLAY RECAP\n", logLength: 11 }}
      canManage
    />,
  );
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Edit" })));
  const dialog = screen.getByRole("dialog", { name: "Edit web-1" });
  expect(within(dialog).getAllByRole("textbox").map((box) => box.getAttribute("id")?.split("-").pop())).toEqual(["name"]);
  expect(within(dialog).queryByRole("spinbutton")).toBeNull();
  expect(dialog.textContent).toContain("only its name changes");
});

// A server Zillsh creates at a provider (M23, T-110).
const created = {
  ...server,
  name: "web-2",
  host: "",
  user: "root",
  provider: "hetzner" as const,
  providerId: null,
  region: "fsn1",
  size: "cpx22",
  hostKeyFingerprint: "SHA256:made",
};
const createRun = { ...summary, id: "r2", playbook: "server_create" };
const createLog = [
  "Zillsh: creating server web-2 at Hetzner: cpx22 in fsn1, Ubuntu 24.04.",
  "Zillsh: creating the firewall web-2, which lets in only SSH (22), HTTP (80) and HTTPS (443).",
  "",
].join("\n");

test("while it is created: Creating, the provider, region and size, its steps, and nothing to confirm or edit", () => {
  render(
    <ServerView
      team={{ id: "t1" }}
      initialServer={{ ...created, status: "creating", facts: null, latestRun: { ...createRun, status: "running" } }}
      initialRun={{ ...createRun, status: "running", log: createLog, logLength: createLog.length }}
      canManage
    />,
  );
  expect(screen.getByText("Creating")).toBeDefined();
  // Properties, without an address until its machine runs.
  const header = document.querySelector("[data-page-header]") as HTMLElement;
  expect(within(header).getAllByRole("term").map((term) => term.textContent)).toEqual(["Provider", "Region", "Size"]);
  expect(within(header).getAllByRole("definition").map((value) => value.textContent)).toEqual([
    "Hetzner",
    "fsn1",
    "cpx22",
  ]);
  expect(screen.getByRole("heading", { name: "Latest run: server_create, running" })).toBeDefined();
  expect(screen.getByLabelText("Run log").textContent).toContain("Zillsh: creating the firewall web-2");
  // The API refuses to edit it until it exists; Retry waits for the run.
  const actions = Array.from(document.querySelectorAll("[data-page-actions] > *")).map(
    (node) => node.getAttribute("aria-label") ?? node.textContent,
  );
  expect(actions).toEqual(["Retry creation", "More actions"]);
  expect(screen.getByRole("button", { name: "Retry creation" })).toHaveProperty("disabled", true);
  // Zillsh made both keys: no command to run, no host key to check.
  expect(screen.getByText("Trusted host key:", { exact: false }).textContent).toBe("Trusted host key: SHA256:made");
  expect(screen.getByText(/gave both to its machine at Hetzner when it created it/)).toBeDefined();
  expect(screen.queryByRole("textbox", { name: "Command that installs it" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Check connection" })).toBeNull();
  expect(screen.getByRole("region", { name: "Danger zone" }).textContent).toContain(
    "Its machine at Hetzner stays unless you delete it too.",
  );
});

test("while it is created it asks every 2 seconds, then follows the bootstrap that comes next", async () => {
  vi.useFakeTimers();
  const bootstrapRun = { ...summary, id: "r3", status: "running" as const };
  get.mockImplementation(async (path: string) => {
    if (path.endsWith("{runId}")) return { data: { ...bootstrapRun, log: "PLAY [Bootstrap]\n", logLength: 17 } };
    return { data: { ...created, host: "172.25.0.6", status: "bootstrapping", facts: null, latestRun: bootstrapRun } };
  });
  render(
    <ServerView
      team={{ id: "t1" }}
      initialServer={{ ...created, status: "creating", facts: null, latestRun: { ...createRun, status: "running" } }}
      initialRun={{ ...createRun, status: "running", log: createLog, logLength: createLog.length }}
      canManage
    />,
  );
  await act(() => vi.advanceTimersByTimeAsync(2000));
  // Another run: read from its start, in place of the creation's log.
  expect(get).toHaveBeenCalledWith("/teams/{teamId}/servers/{serverId}/runs/{runId}", {
    params: { path: { teamId: "t1", serverId: "s1", runId: "r3" }, query: { logOffset: 0 } },
  });
  expect(screen.getByLabelText("Run log").textContent).toBe("PLAY [Bootstrap]\n");
  expect(screen.getByText("Bootstrapping")).toBeDefined();
  // Its address once its machine runs, after the provider, region and size.
  const header = document.querySelector("[data-page-header]") as HTMLElement;
  expect(within(header).getAllByRole("definition").map((value) => value.textContent)).toEqual([
    "Hetzner",
    "fsn1",
    "cpx22",
    "root@172.25.0.6:22",
  ]);
});

const createFailedLog = `${createLog}Zillsh: creating the machine failed: Hetzner has no cpx22 left in fsn1 for now: try another size or region\n`;

test("a failed creation: a banner with the step and the provider's reason, and Retry, which creates again", async () => {
  post.mockResolvedValue({
    data: { ...createRun, id: "r4", status: "queued", log: "", logLength: 0 },
    response: { ok: true, status: 202 },
  });
  render(
    <ServerView
      team={{ id: "t1" }}
      initialServer={{ ...created, status: "failed", facts: null, latestRun: { ...createRun, status: "failed" } }}
      initialRun={{ ...createRun, status: "failed", log: createFailedLog, logLength: createFailedLog.length }}
      canManage
    />,
  );
  const banner = screen.getByRole("region", { name: "Creating web-2 at Hetzner failed" });
  expect(banner.textContent).toContain(
    "Creating the machine failed: Hetzner has no cpx22 left in fsn1 for now: try another size or region",
  );
  expect(screen.queryByRole("region", { name: "The last bootstrap failed" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Edit" })).toBeNull();
  expect(screen.getByRole("button", { name: "Retry creation" })).toHaveProperty("disabled", false);

  await act(async () => fireEvent.click(within(banner).getByRole("button", { name: "Retry" })));
  expect(post).toHaveBeenCalledWith("/teams/{teamId}/servers/{serverId}/bootstrap", {
    params: { path: { teamId: "t1", serverId: "s1" } },
    body: {},
  });
  // Creating again: the banner goes.
  expect(screen.getByText("Creating")).toBeDefined();
  expect(screen.queryByRole("region", { name: "Creating web-2 at Hetzner failed" })).toBeNull();
});

test("a developer sees a failed creation's banner without Retry, and no controls", () => {
  render(
    <ServerView
      team={{ id: "t1" }}
      initialServer={{ ...created, status: "failed", facts: null, latestRun: { ...createRun, status: "failed" } }}
      initialRun={{ ...createRun, status: "failed", log: createFailedLog, logLength: createFailedLog.length }}
      canManage={false}
    />,
  );
  const banner = screen.getByRole("region", { name: "Creating web-2 at Hetzner failed" });
  expect(within(banner).queryByRole("button")).toBeNull();
  expect(screen.queryByRole("button", { name: /Retry|Bootstrap|Delete|Edit|More actions/ })).toBeNull();
});

test("once created and bootstrapped: Edit and Bootstrap again as for any server; its removal offers the machine", async () => {
  render(
    <ServerView
      team={{ id: "t1" }}
      initialServer={{ ...ready, ...created, host: "172.25.0.6", providerId: "60000001", status: "ready" }}
      initialRun={{ ...ready.latestRun, log: "PLAY RECAP\n", logLength: 11 }}
      canManage
    />,
  );
  const actions = Array.from(document.querySelectorAll("[data-page-actions] > *")).map(
    (node) => node.getAttribute("aria-label") ?? node.textContent,
  );
  expect(actions).toEqual(["Edit", "Bootstrap again", "More actions"]);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "More actions" })));
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Delete server…" })));
  const dialog = screen.getByRole("alertdialog", { name: "Delete web-2?" });
  const box = within(dialog).getByRole("checkbox", { name: "Also delete the machine at Hetzner" });
  expect(box.getAttribute("aria-checked")).toBe("false");
  expect(dialog.textContent).toContain("The machine 60000001 and its firewall");
});
