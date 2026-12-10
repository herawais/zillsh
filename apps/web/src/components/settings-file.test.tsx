import { EditorView } from "@codemirror/view";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { emitLiveEvent } from "@/components/live/use-live-events";
import type { components } from "@/lib/api/schema";
import { SettingsFile } from "./settings-file";

type SettingsFileDto = components["schemas"]["SettingsFileDto"];
type Version = components["schemas"]["SettingsVersionDto"];

const { get, put } = vi.hoisted(() => ({ get: vi.fn(), put: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { GET: get, PUT: put } }));

// jsdom lays nothing out; CodeMirror measures text ranges.
beforeAll(() => {
  const rect = { x: 0, y: 0, top: 0, left: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) };
  Range.prototype.getBoundingClientRect = () => rect as DOMRect;
  Range.prototype.getClientRects = () => Object.assign([], { item: () => null }) as unknown as DOMRectList;
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
});

const managed = "; Managed by Zillsh\n[options]\ndb_name = zill_k3x9m2pa\nworkers = 0";
const shop = { id: "k3x9m2pa", name: "shop", serverId: "s1", production: false };

const fileOf = (over: Partial<SettingsFileDto> = {}): SettingsFileDto => ({
  kind: "odoo-conf",
  managed,
  text: "workers = 2",
  versionId: "v1",
  pending: null,
  lastFailed: null,
  repositories: null,
  ...over,
});

const versionOf = (over: Partial<Version> = {}): Version => ({
  id: "v1",
  status: "applied",
  text: "workers = 2",
  runId: "r1",
  error: null,
  createdBy: { id: "u1", name: "Mohammad" },
  createdAt: "2026-12-10T12:00:00Z",
  ...over,
});

/** What the API answers: the file (changeable during a test), its versions, and runs. */
function serve(state: { file: SettingsFileDto; versions?: Version[]; run?: { status: string; log: string } }) {
  get.mockImplementation(async (path: string) => {
    const ok = { ok: true, status: 200 };
    if (path.endsWith("/versions")) return { data: state.versions ?? [], response: ok };
    if (path.includes("/runs/")) {
      const run = state.run ?? { status: "running", log: "TASK [configure]\n" };
      return { data: { ...run, logLength: run.log.length }, response: ok };
    }
    return { data: state.file, response: ok };
  });
  return state;
}

function renderFile(props: Partial<Parameters<typeof SettingsFile>[0]> = {}) {
  const initial = props.initial ?? fileOf();
  render(
    <SettingsFile
      teamId="t1"
      instance={shop}
      kind="odoo-conf"
      title="Odoo configuration"
      description="The instance's odoo.conf."
      canEdit
      hasDatabase
      {...props}
      initial={initial}
    />,
  );
}

const section = () => screen.getByRole("region", { name: "Odoo configuration" });
const editor = (name = "odoo.conf") => EditorView.findFromDOM(screen.getByRole("textbox", { name }))!;
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

/** Types at the end of the editor, as a user does. */
function typeAtEnd(text: string) {
  const view = editor();
  act(() => {
    view.dispatch({ changes: { from: view.state.doc.length, insert: text }, userEvent: "input.type" });
  });
}

async function click(name: string) {
  await act(async () => fireEvent.click(button(name)));
}

/** Lets the first read, which follows the mount, answer. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 5));
  });
}

test("clean: Zillsh's lines locked above the file, and no footer until something changes", async () => {
  serve({ file: fileOf() });
  renderFile();
  await settle();
  expect(editor().state.doc.toString()).toBe(`${managed}\nworkers = 2`);
  expect(editor().contentDOM.querySelectorAll(".cm-lockedLine")).toHaveLength(4);
  expect(screen.queryByRole("button", { name: "Review changes" })).toBeNull();
  expect(screen.queryByRole("button", { name: "Cancel" })).toBeNull();
  expect(screen.queryByText("Unsaved changes")).toBeNull();
  expect(button("History")).toBeDefined();
  expect(section().hasAttribute("data-form-section-wide")).toBe(false);
});

test("dirty: an edit shows the footer, with Unsaved changes and Review changes; Cancel puts the file back", async () => {
  serve({ file: fileOf() });
  renderFile();
  await settle();
  typeAtEnd("\n; Two workers");
  expect(screen.getByText("Unsaved changes")).toBeDefined();
  expect(button("Review changes").disabled).toBe(false);
  await click("Cancel");
  expect(editor().state.doc.toString()).toBe(`${managed}\nworkers = 2`);
  expect(screen.queryByText("Unsaved changes")).toBeNull();
  expect(screen.queryByRole("button", { name: "Review changes" })).toBeNull();
});

test("reviewing: the live file against the edit, side by side at full width; Back keeps the edit", async () => {
  serve({ file: fileOf() });
  renderFile();
  await settle();
  typeAtEnd("\nlimit_time_cpu = 120");
  await click("Review changes");
  expect(section().hasAttribute("data-form-section-wide")).toBe(true);
  const review = screen.getByRole("group", { name: "Review" });
  expect(EditorView.findFromDOM(within(review).getByRole("textbox", { name: "Live file" }))!.state.doc.toString()).toBe(
    "workers = 2\n",
  );
  expect(EditorView.findFromDOM(within(review).getByRole("textbox", { name: "Your edit" }))!.state.doc.toString()).toBe(
    "workers = 2\nlimit_time_cpu = 120\n",
  );
  expect(review.textContent).toContain("1 line added");
  expect(screen.getAllByRole("button").map((one) => one.textContent)).toEqual(["Back", "Apply and restart"]);
  await click("Back");
  expect(editor().state.doc.toString()).toBe(`${managed}\nworkers = 2\nlimit_time_cpu = 120`);
  expect(screen.getByText("Unsaved changes")).toBeDefined();
});

test("⌘S in the editor opens the review; in the review it applies nothing", async () => {
  serve({ file: fileOf() });
  renderFile();
  await settle();
  typeAtEnd("\n; Two");
  const content = editor().contentDOM;
  content.focus();
  await act(async () => fireEvent.keyDown(content, { key: "s", metaKey: true }));
  expect(screen.getByRole("group", { name: "Review" })).toBeDefined();
  await act(async () => fireEvent.keyDown(document.body, { key: "s", ctrlKey: true }));
  expect(put).not.toHaveBeenCalled();
  expect(screen.getByRole("group", { name: "Review" })).toBeDefined();
});

test("applying: Apply and restart sends basedOn, then the editor is read-only, says Applying… and shows the outcome live", async () => {
  const api = serve({ file: fileOf() });
  put.mockResolvedValue({
    data: { version: versionOf({ id: "v2", status: "pending", text: "workers = 2\n; Two" }), runId: "r2" },
    response: { ok: true, status: 202 },
  });
  renderFile();
  await settle();
  typeAtEnd("\n; Two");
  await click("Review changes");
  await click("Apply and restart");
  expect(put).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/settings/{kind}", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa", kind: "odoo-conf" } },
    body: { text: "workers = 2\n; Two", basedOn: "v1" },
  });

  const applying = screen.getByRole("status");
  expect(applying.textContent).toContain("Applying…");
  expect(editor().state.readOnly).toBe(true);
  expect(editor().state.doc.toString()).toBe(`${managed}\nworkers = 2\n; Two`);
  expect(button("Applying…").disabled).toBe(true);

  // The run's log, a click away.
  await click("View log");
  expect(await screen.findByLabelText("Log of the odoo.conf run")).toBeDefined();
  expect(get).toHaveBeenCalledWith("/teams/{teamId}/servers/{serverId}/runs/{runId}", {
    params: { path: { teamId: "t1", serverId: "s1", runId: "r2" }, query: { logOffset: 0 } },
  });

  // The run ends: the version applied, and the live event says so.
  api.file = fileOf({ text: "workers = 2\n; Two", versionId: "v2", managed: managed.replace("\nworkers = 0", "") });
  await act(async () => emitLiveEvent({ type: "changed", kind: "settings", id: "v2", instanceId: "k3x9m2pa" }));
  await settle();
  expect(screen.getByRole("status").textContent).toContain("Applied");
  expect(editor().state.readOnly).toBe(false);
  expect(editor().state.doc.toString()).toBe("; Managed by Zillsh\n[options]\ndb_name = zill_k3x9m2pa\nworkers = 2\n; Two");
  expect(screen.queryByText("Unsaved changes")).toBeNull();
});

test("failed: a failed version says why and that the previous file is still in place, until closed", async () => {
  const initial = fileOf({ lastFailed: { versionId: "v2", runId: "r2", error: "Odoo did not answer on port 8100." } });
  serve({ file: initial });
  renderFile({ initial });
  await settle();
  const alert = screen.getByRole("alert");
  expect(alert.textContent).toContain("The last change failed");
  expect(alert.textContent).toContain("The previous file is still in place.");
  // After a failure the footer shows, with nothing to review yet.
  expect(button("Review changes").disabled).toBe(true);
  expect(within(alert).getByLabelText("Why it failed").textContent).toBe("Odoo did not answer on port 8100.");
  expect(editor().state.doc.toString()).toBe(`${managed}\nworkers = 2`);
  // The diff stays in view: the notice is above the editor only.
  typeAtEnd("\n; Fixed");
  await click("Review changes");
  expect(screen.queryByRole("alert")).toBeNull();
  await click("Back");
  await act(async () => fireEvent.click(within(screen.getByRole("alert")).getByRole("button", { name: "Dismiss" })));
  expect(screen.queryByRole("alert")).toBeNull();
});

test("failed: when this page's change fails, the edit stays in the editor to fix", async () => {
  const api = serve({ file: fileOf() });
  put.mockResolvedValue({
    data: { version: versionOf({ id: "v2", status: "pending", text: "workers = 2\ndb_maxconn = abc" }), runId: "r2" },
    response: { ok: true, status: 202 },
  });
  renderFile();
  await settle();
  typeAtEnd("\ndb_maxconn = abc");
  await click("Review changes");
  await click("Apply and restart");
  api.file = fileOf({ lastFailed: { versionId: "v2", runId: "r2", error: "Odoo did not start." } });
  await act(async () => emitLiveEvent({ type: "changed", kind: "settings", id: "v2", instanceId: "k3x9m2pa" }));
  await settle();
  expect(screen.getByRole("alert").textContent).toContain("The previous file is still in place.");
  expect(editor().state.doc.toString()).toBe(`${managed}\nworkers = 2\ndb_maxconn = abc`);
  expect(screen.getByText("Unsaved changes")).toBeDefined();
});

test("refused: the API's problems show on their lines, back in the editor", async () => {
  serve({ file: fileOf() });
  put.mockResolvedValue({
    error: {
      statusCode: 400,
      error: "Bad Request",
      message: ["Line 2: workers must be a whole number of 0 or more"],
      errors: [{ line: 2, key: "workers", message: "workers must be a whole number of 0 or more" }],
    },
    response: { ok: false, status: 400 },
  });
  renderFile();
  await settle();
  typeAtEnd("\nworkers = abc");
  await click("Review changes");
  await click("Apply and restart");
  expect(section().hasAttribute("data-form-section-wide")).toBe(false);
  expect(editor().contentDOM.querySelector(".cm-problemLine")?.textContent).toBe("workers = abc");
  expect(screen.getByRole("alert").textContent).toContain("Line 2: workers must be a whole number of 0 or more");
});

test("conflict: a 409 says someone else changed the file and Reload loads it in place of the edit", async () => {
  const api = serve({ file: fileOf() });
  put.mockResolvedValue({
    error: {
      statusCode: 409,
      code: "conflict",
      message: "odoo.conf changed since you opened it: reload it, then make your change again",
    },
    response: { ok: false, status: 409 },
  });
  renderFile();
  await settle();
  typeAtEnd("\nworkers = 3");
  await click("Review changes");
  await click("Apply and restart");
  const alert = screen.getByRole("alert");
  expect(alert.textContent).toContain("Someone else changed this file");
  expect(alert.textContent).toContain("odoo.conf changed since you opened it");
  api.file = fileOf({ text: "workers = 4", versionId: "v3" });
  await act(async () => fireEvent.click(within(alert).getByRole("button", { name: "Reload" })));
  expect(editor().state.doc.toString()).toBe(`${managed}\nworkers = 4`);
  expect(screen.queryByText("Unsaved changes")).toBeNull();
  expect(screen.queryByRole("alert")).toBeNull();
});

test("something running: the 409's message shows in the review, which stays open", async () => {
  serve({ file: fileOf() });
  put.mockResolvedValue({
    // The code decides, not the words: these once read as a conflict.
    error: { statusCode: 409, code: "busy", message: "Something is running: the file changed since you opened it" },
    response: { ok: false, status: 409 },
  });
  renderFile();
  await settle();
  typeAtEnd("\nworkers = 3");
  await click("Review changes");
  await click("Apply and restart");
  expect(screen.getByRole("alert").textContent).toBe("Something is running: the file changed since you opened it");
  expect(section().hasAttribute("data-form-section-wide")).toBe(true);
});

test("production: Apply and restart asks first", async () => {
  serve({ file: fileOf() });
  put.mockResolvedValue({ data: { version: versionOf({ id: "v2", status: "pending" }), runId: "r2" }, response: { ok: true, status: 202 } });
  renderFile({ instance: { ...shop, production: true } });
  await settle();
  typeAtEnd("\n; Two");
  await click("Review changes");
  await click("Apply and restart");
  expect(put).not.toHaveBeenCalled();
  const confirm = screen.getByRole("alertdialog", { name: "Apply and restart shop?" });
  expect(confirm.textContent).toContain("shop is production");
  await act(async () => fireEvent.click(within(confirm).getByRole("button", { name: "Apply and restart" })));
  expect(put).toHaveBeenCalledOnce();
});

test("read-only for developers: the file as the API masks it, the notices with View log and Dismiss, nothing that changes it", async () => {
  const initial = fileOf({
    text: "smtp_password = ********",
    lastFailed: { versionId: "v2", runId: "r2", error: "Odoo did not start." },
  });
  serve({ file: initial });
  renderFile({ initial, canEdit: false });
  await settle();
  expect(editor().state.readOnly).toBe(true);
  expect(editor().state.doc.toString()).toContain("smtp_password = ********");
  expect(screen.getByRole("alert").textContent).toContain("The previous file is still in place.");
  const buttons = within(section().closest("form")!).queryAllByRole("button");
  expect(buttons.map((one) => one.textContent || one.getAttribute("aria-label"))).toEqual(["View log", "Dismiss"]);
  expect(section().textContent).toContain("Read-only: only owners and admins change it.");
});

test("no database yet: read-only, and says when it becomes available, also when a save learns it", async () => {
  serve({ file: fileOf({ managed: null, text: "", versionId: null }) });
  renderFile({ initial: fileOf({ managed: null, text: "", versionId: null }), hasDatabase: false });
  await settle();
  expect(screen.getByRole("status").textContent).toBe("Available once the instance's first update has created its database");
  expect(editor().state.readOnly).toBe(true);
  expect(screen.queryByRole("button", { name: "Review changes" })).toBeNull();
  cleanup();

  serve({ file: fileOf() });
  put.mockResolvedValue({
    error: { statusCode: 409, code: "no_database", message: "Change its settings once an update created it" },
    response: { ok: false, status: 409 },
  });
  renderFile();
  await settle();
  typeAtEnd("\n; x");
  await click("Review changes");
  await click("Apply and restart");
  expect(screen.getByRole("status").textContent).toBe("Available once the instance's first update has created its database");
  expect(screen.queryByText(/changed this file/)).toBeNull();
  expect(editor().state.readOnly).toBe(true);
});

test("History: versions with when, who and status; a version restores through the same review", async () => {
  const older = versionOf({ id: "v0", text: "workers = 4", createdAt: "2026-12-09T08:00:00Z" });
  const failedOne = versionOf({ id: "v-1", status: "failed", text: "workers = x", error: "Odoo did not start.", createdAt: "2026-12-08T08:00:00Z" });
  serve({ file: fileOf(), versions: [versionOf(), older, failedOne] });
  put.mockResolvedValue({ data: { version: versionOf({ id: "v2", status: "pending", text: "workers = 4" }), runId: "r2" }, response: { ok: true, status: 202 } });
  renderFile();
  await settle();
  await click("History");
  const list = await screen.findByRole("list", { name: "Versions of odoo.conf" });
  const rows = within(list).getAllByRole("listitem");
  expect(rows.map((row) => row.textContent)).toEqual([
    expect.stringMatching(/Applied.*Dec 10, 2026, 12:00 PM UTC.*Mohammad.*Current/),
    expect.stringMatching(/Applied.*Dec 9, 2026, 8:00 AM UTC.*Mohammad/),
    expect.stringMatching(/Failed.*Dec 8, 2026, 8:00 AM UTC/),
  ]);

  // The current version only opens; an older one compares and restores.
  await act(async () => fireEvent.click(within(rows[0]).getByRole("button", { name: /^Actions for/ })));
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["View"]);
  await act(async () => fireEvent.keyDown(screen.getByRole("menu"), { key: "Escape" }));
  await act(async () => fireEvent.click(within(rows[1]).getByRole("button", { name: /^Actions for/ })));
  expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
    "View",
    "Compare with the current file",
    "Restore this version",
  ]);
  await act(async () => fireEvent.click(screen.getByRole("menuitem", { name: "Restore this version" })));

  expect(section().hasAttribute("data-form-section-wide")).toBe(true);
  const review = screen.getByRole("group", { name: "Review" });
  expect(within(review).getByText("Version of Dec 9, 2026, 8:00 AM UTC")).toBeDefined();
  expect(EditorView.findFromDOM(within(review).getByRole("textbox", { name: "Version of Dec 9, 2026, 8:00 AM UTC" }))!.state.doc.toString()).toBe(
    "workers = 4\n",
  );
  await click("Apply and restart");
  expect(put).toHaveBeenCalledWith("/teams/{teamId}/instances/{instanceId}/settings/{kind}", {
    params: { path: { teamId: "t1", instanceId: "k3x9m2pa", kind: "odoo-conf" } },
    body: { text: "workers = 4", basedOn: "v1" },
  });
  expect(screen.getByRole("status").textContent).toContain("Applying…");
  expect(editor().state.doc.toString()).toBe(`${managed}\nworkers = 4`);
});

test("History: a version opens read-only, with why it failed, and compares with the current file", async () => {
  const failedOne = versionOf({ id: "v0", status: "failed", text: "workers = x", error: "Odoo did not start." });
  serve({ file: fileOf(), versions: [versionOf({ createdAt: "2026-12-10T13:00:00Z" }), failedOne] });
  renderFile();
  await settle();
  await click("History");
  const list = await screen.findByRole("list", { name: "Versions of odoo.conf" });
  await act(async () => fireEvent.click(within(list).getByRole("button", { name: "Dec 10, 2026, 12:00 PM UTC" })));
  const name = "Version of Dec 10, 2026, 12:00 PM UTC";
  expect(editor(name).state.doc.toString()).toBe("workers = x");
  expect(editor(name).state.readOnly).toBe(true);
  expect(screen.getByLabelText("Why it failed").textContent).toBe("Odoo did not start.");
  await click("Compare with the current file");
  expect(screen.getByRole("group", { name: "Comparison" })).toBeDefined();
  expect(section().textContent).toContain(
    "The current odoo.conf on the left, the version of Dec 10, 2026, 12:00 PM UTC on the right.",
  );
  expect(screen.getAllByRole("button").map((one) => one.textContent)).toEqual(["Back", "Restore this version"]);
  await click("Restore this version");
  expect(screen.getByRole("group", { name: "Review" })).toBeDefined();
  expect(button("Apply and restart")).toBeDefined();
  await click("Back");
  expect(screen.getByRole("heading", { name })).toBeDefined();
  await click("Back to history");
  await click("Back to the editor");
  expect(editor().state.doc.toString()).toBe(`${managed}\nworkers = 2`);
});

test("smtp_* lines off production: a hint says they apply once Production is on", async () => {
  const initial = fileOf({ text: "smtp_server = mail.example.com" });
  serve({ file: initial });
  renderFile({ initial });
  await settle();
  expect(screen.getByText(/lines apply once Production is on/).textContent).toBe("smtp_* lines apply once Production is on");
  cleanup();
  serve({ file: initial });
  renderFile({ initial, instance: { ...shop, production: true } });
  await settle();
  expect(screen.queryByText(/lines apply once Production is on/)).toBeNull();
});

test("requirements.txt: the editor beside each repository's own, None when it has none", async () => {
  const initial: SettingsFileDto = {
    kind: "requirements",
    managed: null,
    text: "tabulate==0.9.0",
    versionId: "v1",
    pending: null,
    lastFailed: null,
    repositories: [
      { id: "r1", name: "acme/addons", kind: "addons", requirements: "phonenumbers==8.13.0\n" },
      { id: "r2", name: "acme/enterprise", kind: "enterprise", requirements: "" },
      { id: "r3", name: "acme/new", kind: "addons", requirements: null },
    ],
  };
  serve({ file: initial });
  renderFile({ initial, kind: "requirements", title: "Python requirements" });
  await settle();
  expect(editor("requirements.txt").state.doc.toString()).toBe("tabulate==0.9.0");
  expect(screen.getByRole("group", { name: "requirements.txt of acme/addons" }).textContent).toContain("phonenumbers==8.13.0");
  expect(screen.getByRole("group", { name: "requirements.txt of acme/enterprise" }).textContent).toContain("None");
  expect(screen.getByRole("group", { name: "requirements.txt of acme/new" }).textContent).toContain("Not in an update yet");
});
