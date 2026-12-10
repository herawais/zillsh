import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { InstanceSettings } from "@/lib/instance-settings";
import { InstanceConfiguration } from "./instance-configuration";
import { emitLiveEvent } from "./live/use-live-events";

const { get, put } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { GET: get, PUT: put } }));

const SETTINGS = "/teams/{teamId}/instances/{instanceId}/settings";
const instance = {
  id: "k3x9m2pa",
  serverId: "s1",
  branch: "staging",
  stage: "staging" as const,
  memoryLimit: 2147483648,
  odooVersion: "17.0" as const,
};
const empty: InstanceSettings = { odooOptions: {}, pythonPackages: [], requirements: "", pending: null, lastRun: null };

// What the API holds: the settings, and the runs' logs, read from logOffset on.
let stored: InstanceSettings;
let runs: Record<string, { status: string; log: string }>;

beforeEach(() => {
  runs = {};
  get.mockImplementation(
    async (path: string, { params }: { params: { path: { runId?: string }; query?: { logOffset: number } } }) => {
      if (path === SETTINGS) return { data: stored };
      const run = runs[params.path.runId!];
      return {
        data: { status: run.status, log: run.log.slice(params.query!.logOffset), logLength: run.log.length },
      };
    },
  );
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

function show(settings: InstanceSettings, props: Partial<Parameters<typeof InstanceConfiguration>[0]> = {}) {
  stored = settings;
  return render(
    <div>
      <InstanceConfiguration
        teamId="t1"
        instance={instance}
        canEdit
        readOnlyReason="Only owners and admins can change these settings."
        initial={settings}
        {...props}
      />
    </div>,
  );
}

const field = (name: string) => screen.getByRole("spinbutton", { name }) as HTMLInputElement;
const packages = () => screen.getByRole("textbox", { name: "Extra packages" }) as HTMLTextAreaElement;
const saveOptions = () => screen.getByRole("button", { name: "Save and restart" });
const savePackages = () => screen.getByRole("button", { name: "Save and install" });
const odooSection = () => screen.getByRole("region", { name: "Odoo configuration" });
const status = () => screen.getByRole("region", { name: "Settings change" });
const accepted = (data: InstanceSettings, status = 202) => ({ data, response: { ok: true, status } });

test("empty: each field shows Odoo's default, nothing is custom, and the repository has no requirements.txt", async () => {
  show(empty);
  expect(field("Workers").value).toBe("");
  expect(field("Workers").placeholder).toBe("0");
  expect(field("Cron threads").placeholder).toBe("2");
  expect(field("Soft memory limit (MB)").placeholder).toBe("2048");
  expect(field("Hard memory limit (MB)").placeholder).toBe("2560");
  expect(field("CPU time limit (s)").placeholder).toBe("60");
  expect(field("Real time limit (s)").placeholder).toBe("120");
  const level = screen.getByRole("combobox", { name: "Log level" }) as HTMLSelectElement;
  expect(level.value).toBe("");
  expect(level.selectedOptions[0].textContent).toBe("info (Odoo's default)");
  expect((screen.getByRole("textbox", { name: "Server-wide modules" }) as HTMLInputElement).placeholder).toBe(
    "base,web",
  );
  expect(screen.getByText("No custom parameters.")).toBeDefined();
  expect(screen.getByText("The repository has no requirements.txt.")).toBeDefined();
  expect(packages().value).toBe("");
  // No run yet, nothing to save yet, and no hint about workers.
  expect(screen.queryByRole("region", { name: "Settings change" })).toBeNull();
  expect(saveOptions()).toHaveProperty("disabled", true);
  expect(savePackages()).toHaveProperty("disabled", true);
  expect(screen.queryByText(/Each worker can use/)).toBeNull();
  await waitFor(() => expect(get).toHaveBeenCalledWith(SETTINGS, { params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } } }));
});

test("filled: saves the options with memory in bytes, shows Applying…, and follows the run to its end", async () => {
  const filled: InstanceSettings = {
    odooOptions: { workers: "2", limit_memory_hard: "1073741824", db_maxconn: "32" },
    pythonPackages: ["tabulate==0.9.0"],
    requirements: "phonenumbers\n",
    pending: null,
    lastRun: { id: "r0", status: "success", finishedAt: "2026-12-10T10:00:00.000Z" },
  };
  show(filled);
  expect(field("Workers").value).toBe("2");
  expect(field("Hard memory limit (MB)").value).toBe("1024");
  expect((screen.getByRole("textbox", { name: "Parameter 1 name" }) as HTMLInputElement).value).toBe("db_maxconn");
  expect((screen.getByRole("textbox", { name: "Parameter 1 value" }) as HTMLInputElement).value).toBe("32");
  expect(screen.getByText("phonenumbers")).toBeDefined();
  expect(packages().value).toBe("tabulate==0.9.0");
  expect(status().textContent).toContain("Settings applied");
  expect(status().textContent).toContain("Dec 10, 2026, 10:00 AM UTC");

  // Workers above 0: each may use up to the hard limit, within the instance's memory.
  expect(screen.getByText(/2 workers × 1024 MB is 2048 MB, within it\./)).toBeDefined();
  expect(field("Workers").getAttribute("aria-describedby")).toContain("workers-hint");
  fireEvent.change(field("Workers"), { target: { value: "4" } });
  expect(screen.getByText(/4 workers × 1024 MB is 4096 MB: more than that limit/)).toBeDefined();
  expect(screen.getByText(/share the instance's memory limit of 2 GB/)).toBeDefined();

  fireEvent.change(field("Soft memory limit (MB)"), { target: { value: "512" } });
  fireEvent.click(screen.getByRole("button", { name: "Add parameter" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Parameter 2 name" }), { target: { value: "limit_request" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Parameter 2 value" }), { target: { value: "8192" } });
  expect(within(odooSection().parentElement!).getByText("Unsaved changes")).toBeDefined();

  const applying: InstanceSettings = {
    ...filled,
    pending: {
      odooOptions: { workers: "4", limit_memory_soft: "536870912", limit_memory_hard: "1073741824", db_maxconn: "32", limit_request: "8192" },
      pythonPackages: ["tabulate==0.9.0"],
      runId: "r1",
    },
    lastRun: { id: "r1", status: "queued", finishedAt: null },
  };
  put.mockResolvedValue(accepted(applying));
  await act(async () => fireEvent.click(saveOptions()));
  expect(put).toHaveBeenCalledWith(SETTINGS, {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa" } },
    body: { odooOptions: applying.pending!.odooOptions, pythonPackages: ["tabulate==0.9.0"] },
  });

  // Both sections are read-only while it applies, and show what is being applied.
  expect(status().textContent).toContain("Applying…");
  expect(screen.queryByRole("spinbutton")).toBeNull();
  expect(screen.queryByRole("textbox")).toBeNull();
  expect(screen.queryByRole("button", { name: /^Save/ })).toBeNull();
  expect(screen.getAllByText(/^Applying… These settings can be changed again/)).toHaveLength(2);
  expect(screen.getByText("limit_request")).toBeDefined();
  expect(screen.getByText("512")).toBeDefined();

  // The run ends: the instance's "changed" reads the settings again.
  stored = {
    ...filled,
    odooOptions: applying.pending!.odooOptions,
    lastRun: { id: "r1", status: "success", finishedAt: "2026-12-10T10:05:00.000Z" },
  };
  await act(async () => emitLiveEvent({ type: "changed", kind: "instance", id: "k3x9m2pa" }));
  await waitFor(() => expect(status().textContent).toContain("Settings applied"));
  expect(field("Workers").value).toBe("4");
  expect(field("Soft memory limit (MB)").value).toBe("512");
  expect(saveOptions()).toHaveProperty("disabled", true);
});

test("another instance's change is not this one's", async () => {
  show(empty);
  await waitFor(() => expect(get).toHaveBeenCalledTimes(1));
  await act(async () => emitLiveEvent({ type: "changed", kind: "instance", id: "other123" }));
  await act(async () => emitLiveEvent({ type: "changed", kind: "build", id: "b1", projectId: "p1" }));
  expect(get).toHaveBeenCalledTimes(1);
  await act(async () => emitLiveEvent({ type: "reset" }));
  expect(get).toHaveBeenCalledTimes(2);
});

test("pending: read-only with the values being applied, and the run's log a click away", async () => {
  runs.r1 = { status: "running", log: "TASK [odoo_instance : Install the Python packages] ****\n" };
  const pending: InstanceSettings = {
    ...empty,
    pending: { odooOptions: { workers: "2" }, pythonPackages: ["tabulate==0.9.0"], runId: "r1" },
    lastRun: { id: "r1", status: "running", finishedAt: null },
  };
  show(pending);
  expect(status().textContent).toContain("Applying…");
  expect(screen.queryByRole("spinbutton")).toBeNull();
  expect(screen.queryByRole("button", { name: "Add parameter" })).toBeNull();
  const workers = within(odooSection()).getByText("Workers").nextElementSibling!;
  expect(workers.textContent).toBe("2");
  expect(screen.getByText("tabulate==0.9.0")).toBeDefined();
  // No log is read until it is asked for.
  expect(get).not.toHaveBeenCalledWith("/teams/{teamId}/servers/{serverId}/runs/{runId}", expect.anything());

  const view = screen.getByRole("button", { name: "View log" });
  await act(async () => fireEvent.click(view));
  expect(view.getAttribute("aria-expanded")).toBe("true");
  expect(get).toHaveBeenCalledWith("/teams/{teamId}/servers/{serverId}/runs/{runId}", {
    params: { path: { teamId: "t1", serverId: "s1", runId: "r1" }, query: { logOffset: 0 } },
  });
  const log = await screen.findByLabelText("Settings run log");
  await waitFor(() => expect(log.textContent).toContain("Install the Python packages"));

  // The log sees the run end: should the event go unheard, the settings are read again.
  runs.r1 = { status: "success", log: `${runs.r1.log}ok: [target]\n` };
  stored = { ...empty, odooOptions: { workers: "2" }, pythonPackages: ["tabulate==0.9.0"], lastRun: { id: "r1", status: "success", finishedAt: "2026-12-10T10:05:00.000Z" } };
  await waitFor(() => expect(log.textContent).toContain("ok: [target]"), { timeout: 3000 });
  await waitFor(() => expect(status().textContent).toContain("Settings applied"), { timeout: 3000 });
  expect(field("Workers").value).toBe("2");
});

test("failed: says why, and that the previous settings were kept", async () => {
  const result = {
    changed: false,
    msg: "non-zero return code",
    stderr: "ERROR: Could not find a version that satisfies the requirement nope==1.0 (from versions: none)",
  };
  runs.r2 = {
    status: "failed",
    log: `TASK [odoo_instance : Install the Python packages] ****\nfatal: [target]: FAILED! => ${JSON.stringify(result)}\n`,
  };
  show({
    ...empty,
    odooOptions: { workers: "2" },
    lastRun: { id: "r2", status: "failed", finishedAt: "2026-12-10T10:05:00.000Z" },
  });
  const alert = within(status()).getByRole("alert");
  expect(alert.textContent).toContain("The last change failed");
  expect(alert.textContent).toContain("The instance kept its previous settings, shown below.");
  const why = await screen.findByLabelText("Why it failed");
  expect(why.textContent).toContain("Install the Python packages");
  expect(why.textContent).toContain("Could not find a version that satisfies the requirement nope==1.0");
  // The kept settings stay editable.
  expect(field("Workers").value).toBe("2");
  expect(saveOptions()).toBeDefined();
  // The whole log is a click away.
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "View log" })));
  expect(screen.getByLabelText("Settings run log").textContent).toContain("fatal: [target]");
});

test("a 400 puts each error on its field, its parameter row or its line", async () => {
  show({ ...empty, pythonPackages: ["tabulate==0.9.0"] });

  // A package line: line 3 of the text area is package 1, after a blank line.
  fireEvent.change(packages(), { target: { value: "tabulate==0.9.0\n\n-e ." } });
  put.mockResolvedValue({
    error: {
      statusCode: 400,
      error: "Bad Request",
      message: ["pythonPackages[1] must be a package name with …"],
      errors: [{ field: "pythonPackages", index: 1, message: "must be a package name with …" }],
    },
    response: { ok: false, status: 400 },
  });
  await act(async () => fireEvent.click(savePackages()));
  expect(put.mock.calls[0][1].body).toEqual({ odooOptions: {}, pythonPackages: ["tabulate==0.9.0", "-e ."] });
  expect(screen.getByText("Line 3 must be a package name with …")).toBeDefined();
  expect(packages().getAttribute("aria-invalid")).toBe("true");
  expect(packages().value).toBe("tabulate==0.9.0\n\n-e ."); // kept, to fix

  // An option with a field, and a custom parameter's row.
  fireEvent.change(field("Hard memory limit (MB)"), { target: { value: "100" } });
  fireEvent.click(screen.getByRole("button", { name: "Add parameter" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Parameter 1 name" }), { target: { value: "db_name" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Parameter 1 value" }), { target: { value: "other" } });
  put.mockResolvedValue({
    error: {
      statusCode: 400,
      error: "Bad Request",
      message: ["…"],
      errors: [
        { field: "odooOptions", option: "limit_memory_hard", message: "must be a whole number of bytes" },
        { field: "odooOptions", option: "db_name", message: "is set by Zillsh" },
      ],
    },
    response: { ok: false, status: 400 },
  });
  await act(async () => fireEvent.click(saveOptions()));
  expect(put.mock.calls[1][1].body).toEqual({
    odooOptions: { limit_memory_hard: "104857600", db_name: "other" },
    pythonPackages: ["tabulate==0.9.0"],
  });
  expect(field("Hard memory limit (MB)").getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByText("limit_memory_hard must be a number of MB, 0 or more")).toBeDefined();
  expect(screen.getByRole("textbox", { name: "Parameter 1 name" }).getAttribute("aria-invalid")).toBe("true");
  expect(screen.getByText("db_name is set by Zillsh")).toBeDefined();

  // A refusal without errors to place, such as a change still applying, is said as a whole.
  put.mockResolvedValue({
    error: { statusCode: 409, message: "A settings change is still being applied" },
    response: { ok: false, status: 409 },
  });
  await act(async () => fireEvent.click(saveOptions()));
  expect(within(odooSection()).getByText("A settings change is still being applied")).toBeDefined();
});

test("a parameter named after a field above, or given twice, is refused before sending", async () => {
  show(empty);
  fireEvent.click(screen.getByRole("button", { name: "Add parameter" }));
  fireEvent.change(screen.getByRole("textbox", { name: "Parameter 1 name" }), { target: { value: "workers" } });
  fireEvent.change(screen.getByRole("textbox", { name: "Parameter 1 value" }), { target: { value: "4" } });
  expect(screen.getByText("workers has its own field above")).toBeDefined();
  await act(async () => fireEvent.click(saveOptions()));
  expect(put).not.toHaveBeenCalled();
});

test("a save that changes nothing applies nothing", async () => {
  show({ ...empty, odooOptions: { workers: "2" } });
  fireEvent.change(field("Workers"), { target: { value: " 2" } });
  put.mockResolvedValue(accepted({ ...empty, odooOptions: { workers: "2" } }, 200));
  await act(async () => fireEvent.click(saveOptions()));
  expect(screen.getByText("Nothing changed, so nothing was applied.")).toBeDefined();
  expect(screen.queryByRole("region", { name: "Settings change" })).toBeNull();
  expect(saveOptions()).toHaveProperty("disabled", true);
});

test("Cancel puts the form back, rows included", () => {
  show({ ...empty, odooOptions: { db_maxconn: "32" } });
  fireEvent.click(screen.getByRole("button", { name: "Remove parameter 1" }));
  expect(screen.queryByRole("textbox", { name: "Parameter 1 name" })).toBeNull();
  expect(within(odooSection().parentElement!).getByText("Unsaved changes")).toBeDefined();
  fireEvent.click(within(odooSection().parentElement!).getByRole("button", { name: "Cancel" }));
  expect((screen.getByRole("textbox", { name: "Parameter 1 name" }) as HTMLInputElement).value).toBe("db_maxconn");
  expect(within(odooSection().parentElement!).queryByText("Unsaved changes")).toBeNull();
});

test("production asks before it restarts, and before it installs", async () => {
  show(empty, { instance: { ...instance, branch: "main", stage: "production" } });
  put.mockResolvedValue(accepted({ ...empty, pending: { odooOptions: { workers: "2" }, pythonPackages: [], runId: "r1" }, lastRun: { id: "r1", status: "queued", finishedAt: null } }));
  fireEvent.change(field("Workers"), { target: { value: "2" } });
  await act(async () => fireEvent.click(saveOptions()));
  const dialog = screen.getByRole("alertdialog", { name: "Restart main with the new settings?" });
  expect(dialog.textContent).toContain("open sessions reconnect");
  expect(put).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Save and restart" })));
  expect(put).toHaveBeenCalledOnce();
  expect(put.mock.calls[0][1].body).toEqual({ odooOptions: { workers: "2" }, pythonPackages: [] });
  expect(status().textContent).toContain("Applying…");
});

test("production asks before it installs packages", async () => {
  show(empty, { instance: { ...instance, branch: "main", stage: "production" } });
  fireEvent.change(packages(), { target: { value: "tabulate==0.9.0" } });
  await act(async () => fireEvent.click(savePackages()));
  const dialog = screen.getByRole("alertdialog", { name: "Install the packages and restart main?" });
  await act(async () => fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" })));
  expect(put).not.toHaveBeenCalled();
});

test("a stage that catches mail shows production's smtp_* options, locked, and sends them back unchanged", async () => {
  const kept = { smtp_server: "smtp.example.com", smtp_password: "hunter2" };
  show({ ...empty, odooOptions: { ...kept, workers: "2" } });
  const section = odooSection();
  expect(within(section).getByText("smtp_server")).toBeDefined();
  expect(within(section).getByText("smtp.example.com")).toBeDefined();
  expect(within(section).queryByText("hunter2")).toBeNull(); // a credential is never shown
  expect(within(section).getAllByText("Kept from production: it applies again there")).toHaveLength(2);
  expect(screen.queryByRole("textbox", { name: "Parameter 1 name" })).toBeNull();
  expect(section.textContent).toContain("as this stage catches its mail");

  fireEvent.change(field("Workers"), { target: { value: "3" } });
  put.mockResolvedValue(accepted({ ...empty, odooOptions: { ...kept, workers: "3" } }));
  await act(async () => fireEvent.click(saveOptions()));
  expect(put.mock.calls[0][1].body.odooOptions).toEqual({ ...kept, workers: "3" });
});

test("read-only: developers see the values, without inputs or buttons", () => {
  show(
    {
      ...empty,
      odooOptions: { workers: "2", limit_memory_soft: "1073741824", db_maxconn: "32", smtp_password: "hunter2" },
      pythonPackages: ["tabulate==0.9.0"],
      requirements: "phonenumbers\n",
    },
    { canEdit: false },
  );
  expect(screen.queryAllByRole("textbox")).toHaveLength(0);
  expect(screen.queryAllByRole("spinbutton")).toHaveLength(0);
  expect(screen.queryAllByRole("combobox")).toHaveLength(0);
  expect(screen.queryAllByRole("button")).toHaveLength(0);
  const section = odooSection();
  expect(within(section).getByText("Workers").nextElementSibling!.textContent).toBe("2");
  expect(within(section).getByText("Soft memory limit (MB)").nextElementSibling!.textContent).toBe("1024");
  expect(within(section).getByText("Log level").nextElementSibling!.textContent).toBe("info (Odoo's default)");
  expect(within(section).getByText("db_maxconn")).toBeDefined();
  expect(within(section).queryByText("hunter2")).toBeNull();
  expect(screen.getByText("tabulate==0.9.0")).toBeDefined();
  expect(screen.getByText("phonenumbers")).toBeDefined();
  expect(screen.getAllByText("Only owners and admins can change these settings.")).toHaveLength(2);
});
