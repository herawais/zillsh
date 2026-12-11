import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";
import { DEFAULT_EVENTS, DestinationDialog, EVENT_GROUPS, EVENT_LABELS, type Destination } from "./destination-dialog";

const { post, patch, refresh } = vi.hoisted(() => ({ post: vi.fn(), patch: vi.fn(), refresh: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { POST: post, PATCH: patch } }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const slack: Destination = {
  id: "d1",
  name: "#prod-alerts",
  type: "slack",
  urlHint: "https://hooks.slack.com/…/x9Qa",
  events: ["update_failed", "server_problems"],
  productionOnly: false,
  lastSuccessAt: null,
  lastFailureAt: null,
  lastError: null,
  createdAt: "2026-12-11T09:00:00Z",
};

function renderDialog(destination?: Destination) {
  const onOpenChange = vi.fn();
  render(<DestinationDialog teamId="t1" destination={destination} open onOpenChange={onOpenChange} />);
  return { dialog: screen.getByRole("dialog"), onOpenChange };
}

const group = (dialog: HTMLElement, name: string) => within(dialog).getByRole("group", { name });
/** The labels of a group's ticked checkboxes, in order. */
const ticked = (dialog: HTMLElement, name: string) => {
  const fieldset = group(dialog, name);
  return Array.from(fieldset.querySelectorAll("label"), (label) => label.textContent ?? "").filter(
    (label) => within(fieldset).getByRole("checkbox", { name: label }).getAttribute("aria-checked") === "true",
  );
};
const textbox = (dialog: HTMLElement, name: string) => within(dialog).getByRole("textbox", { name }) as HTMLInputElement;
const button = (dialog: HTMLElement, name: string) => within(dialog).getByRole("button", { name }) as HTMLButtonElement;
const errorOf = (input: HTMLElement) =>
  (input.getAttribute("aria-describedby") ?? "")
    .split(" ")
    .map((id) => document.getElementById(id))
    .find((node) => node?.getAttribute("data-slot") === "field-error")?.textContent;

test("Add: Slack first, with the line about Mattermost, Rocket.Chat and Discord; the problems ticked, the successes not", () => {
  const { dialog } = renderDialog();
  expect(within(dialog).getByRole("heading", { name: "Add destination" })).toBeDefined();
  const types = within(dialog).getAllByRole("radio");
  expect(types.map((radio) => radio.getAttribute("aria-checked"))).toEqual(["true", "false"]);
  expect(within(dialog).getByRole("radio", { name: /^Slack/ })).toBe(types[0]);
  expect(within(dialog).getByRole("radio", { name: /^Webhook/ })).toBe(types[1]);
  expect(dialog.textContent).toContain("Mattermost, Rocket.Chat and Discord's /slack URLs work too.");
  expect(textbox(dialog, "Name").value).toBe("");
  expect(textbox(dialog, "URL").value).toBe("");

  expect(ticked(dialog, "Problems")).toEqual([
    "Update failed",
    "Backup failed",
    "Restore failed",
    "Instance removal failed",
    "Server bootstrap failed",
    "Server problems",
  ]);
  expect(within(group(dialog, "Successes")).getAllByRole("checkbox")).toHaveLength(4);
  expect(ticked(dialog, "Successes")).toEqual([]);
  expect(within(dialog).getByRole("switch", { name: "Production instances only" }).getAttribute("aria-checked")).toBe(
    "false",
  );
  expect(within(dialog).getAllByRole("button").map((node) => node.textContent).slice(-2)).toEqual([
    "Cancel",
    "Add destination",
  ]);
});

test("the groups hold every event the API offers, once; the defaults are the problems", () => {
  const grouped = EVENT_GROUPS.flatMap((one) => one.events);
  expect([...grouped].sort()).toEqual(Object.keys(EVENT_LABELS).sort());
  expect(new Set(grouped).size).toBe(grouped.length);
  expect(DEFAULT_EVENTS).toEqual(EVENT_GROUPS.find((one) => one.title === "Problems")!.events);
});

test("without a name, a URL or an event, says so under each and sends nothing", async () => {
  const { dialog } = renderDialog();
  for (const box of within(group(dialog, "Problems")).getAllByRole("checkbox")) {
    await act(async () => fireEvent.click(box));
  }
  await act(async () => fireEvent.click(button(dialog, "Add destination")));

  expect(errorOf(textbox(dialog, "Name"))).toBe("Give the destination a name.");
  expect(errorOf(textbox(dialog, "URL"))).toBe("Paste the URL to send to.");
  expect(errorOf(group(dialog, "Problems"))).toBe("Choose at least one event.");
  expect(textbox(dialog, "Name").getAttribute("aria-invalid")).toBe("true");
  expect(post).not.toHaveBeenCalled();
});

test("adds a Slack destination with its events in order and the switch, then closes", async () => {
  post.mockResolvedValue({ data: { ...slack, secret: null }, response: { ok: true, status: 201 } });
  const { dialog, onOpenChange } = renderDialog();
  fireEvent.change(textbox(dialog, "Name"), { target: { value: " #prod-alerts " } });
  fireEvent.change(textbox(dialog, "URL"), { target: { value: "https://hooks.slack.com/services/T0/B0/x9Qa" } });
  await act(async () => fireEvent.click(within(dialog).getByRole("checkbox", { name: "Server ready" })));
  await act(async () => fireEvent.click(within(dialog).getByRole("checkbox", { name: "Backup failed" })));
  await act(async () => fireEvent.click(within(dialog).getByRole("checkbox", { name: "Update succeeded" })));
  await act(async () => fireEvent.click(within(dialog).getByRole("switch", { name: "Production instances only" })));
  await act(async () => fireEvent.click(button(dialog, "Add destination")));

  expect(post).toHaveBeenCalledWith("/teams/{teamId}/destinations", {
    params: { path: { teamId: "t1" } },
    body: {
      type: "slack",
      name: "#prod-alerts",
      url: "https://hooks.slack.com/services/T0/B0/x9Qa",
      events: [
        "update_failed",
        "restore_failed",
        "removal_failed",
        "bootstrap_failed",
        "server_problems",
        "update_succeeded",
        "server_ready",
      ],
      productionOnly: true,
    },
  });
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(refresh).toHaveBeenCalled();
  expect(screen.queryByRole("textbox", { name: "Webhook secret" })).toBeNull();
});

test("after adding a Webhook, shows its secret once, with a copy field", async () => {
  const secret = "ab".repeat(32);
  post.mockResolvedValue({
    data: { ...slack, id: "d2", name: "receiver", type: "webhook", secret },
    response: { ok: true, status: 201 },
  });
  const { dialog, onOpenChange } = renderDialog();
  await act(async () => fireEvent.click(within(dialog).getByRole("radio", { name: /^Webhook/ })));
  fireEvent.change(textbox(dialog, "Name"), { target: { value: "receiver" } });
  fireEvent.change(textbox(dialog, "URL"), { target: { value: "https://example.com/hook" } });
  await act(async () => fireEvent.click(button(dialog, "Add destination")));

  expect(post.mock.calls[0][1].body).toMatchObject({ type: "webhook", events: DEFAULT_EVENTS, productionOnly: false });
  const shown = screen.getByRole("dialog", { name: "Copy the secret of receiver" });
  expect(shown.textContent).toContain("It is shown only once");
  expect(textbox(shown, "Webhook secret").value).toBe(secret);
  expect(button(shown, "Copy Webhook secret")).toBeDefined();
  expect(onOpenChange).not.toHaveBeenCalled();

  await act(async () => fireEvent.click(button(shown, "Done")));
  expect(onOpenChange).toHaveBeenCalledWith(false);
});

test("shows the API's refusals under their fields, and what names none over the form", async () => {
  const { dialog } = renderDialog();
  fireEvent.change(textbox(dialog, "Name"), { target: { value: "#prod-alerts" } });
  fireEvent.change(textbox(dialog, "URL"), { target: { value: "http://hooks.example.com/x" } });

  post.mockResolvedValueOnce({ error: { message: "Must use HTTPS" }, response: { ok: false, status: 400 } });
  await act(async () => fireEvent.click(button(dialog, "Add destination")));
  expect(errorOf(textbox(dialog, "URL"))).toBe("Must use HTTPS");

  post.mockResolvedValueOnce({
    error: { message: "Another destination of the team has this name" },
    response: { ok: false, status: 409 },
  });
  await act(async () => fireEvent.click(button(dialog, "Add destination")));
  expect(errorOf(textbox(dialog, "Name"))).toBe("Another destination of the team has this name");
  expect(errorOf(textbox(dialog, "URL"))).toBeUndefined();

  post.mockResolvedValueOnce({
    error: { message: ["name must be shorter than or equal to 60 characters"] },
    response: { ok: false, status: 400 },
  });
  await act(async () => fireEvent.click(button(dialog, "Add destination")));
  expect(errorOf(textbox(dialog, "Name"))).toBe("name must be shorter than or equal to 60 characters");

  post.mockResolvedValueOnce({
    error: { message: "A team has at most 10 destinations" },
    response: { ok: false, status: 409 },
  });
  await act(async () => fireEvent.click(button(dialog, "Add destination")));
  expect(within(dialog).getByRole("alert").textContent).toBe("A team has at most 10 destinations");
});

test("Edit: no type, the URL empty with the hint as its placeholder; Save waits for a change and keeps the URL", async () => {
  patch.mockResolvedValue({ data: slack, response: { ok: true, status: 200 } });
  const { dialog, onOpenChange } = renderDialog(slack);
  expect(within(dialog).getByRole("heading", { name: "Edit #prod-alerts" })).toBeDefined();
  expect(within(dialog).queryByRole("radio")).toBeNull();
  expect(textbox(dialog, "Name").value).toBe("#prod-alerts");
  const url = textbox(dialog, "URL");
  expect(url.value).toBe("");
  expect(url.placeholder).toBe("https://hooks.slack.com/…/x9Qa");
  expect(dialog.textContent).toContain("Leave it empty to keep the current URL.");
  expect(ticked(dialog, "Problems")).toEqual(["Update failed", "Server problems"]);
  expect(button(dialog, "Save").disabled).toBe(true);

  await act(async () => fireEvent.click(within(dialog).getByRole("checkbox", { name: "Update succeeded" })));
  await act(async () => fireEvent.click(within(dialog).getByRole("switch", { name: "Production instances only" })));
  expect(button(dialog, "Save").disabled).toBe(false);
  await act(async () => fireEvent.click(button(dialog, "Save")));

  expect(patch).toHaveBeenCalledWith("/teams/{teamId}/destinations/{destinationId}", {
    params: { path: { teamId: "t1", destinationId: "d1" } },
    body: { name: "#prod-alerts", events: ["update_failed", "server_problems", "update_succeeded"], productionOnly: true },
  });
  expect(onOpenChange).toHaveBeenCalledWith(false);
  expect(refresh).toHaveBeenCalled();
});

test("Edit with a new URL sends it", async () => {
  patch.mockResolvedValue({ data: slack, response: { ok: true, status: 200 } });
  const { dialog } = renderDialog(slack);
  fireEvent.change(textbox(dialog, "URL"), { target: { value: "https://hooks.slack.com/services/T0/B0/n3w1" } });
  await act(async () => fireEvent.click(button(dialog, "Save")));
  expect(patch.mock.calls[0][1].body).toEqual({
    name: "#prod-alerts",
    events: ["update_failed", "server_problems"],
    productionOnly: false,
    url: "https://hooks.slack.com/services/T0/B0/n3w1",
  });
});
