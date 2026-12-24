import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { InstanceLog } from "./instance-log";

const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock("@/lib/api/client", () => ({ api: { GET: get } }));

// Node's own localStorage, without a file, hides jsdom's: a Map stands in for it.
beforeEach(() => {
  const items = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => items.get(key) ?? null,
    setItem: (key: string, value: string) => void items.set(key, value),
  });
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const LOG = "/teams/{teamId}/instances/{instanceId}/log";
const path = { teamId: "t1", instanceId: "k3x9m2pa" };
const answer = (lines: string[], cursor: string | null = null) => ({ data: { lines, cursor }, response: { status: 200 } });

const odoo = (level: string, message: string) =>
  `2026-12-13T05:22:52+00:00 web-1 odoo[4242]: 2026-12-13 05:22:52,123 4242 ${level} zill_k3x9m2pa ${message}`;
const plain = (message: string) => `2026-12-13T05:22:52+00:00 web-1 odoo[4242]: ${message}`;

const startup = odoo("INFO", "odoo: Odoo version 17.0");
const request = odoo("INFO", 'werkzeug: "GET /web/login HTTP/1.0" 200');
const warning = odoo("WARNING", "odoo.models: a warning");
const firstError = odoo("ERROR", "odoo.http: Exception during request handling.");
const traceback = plain("AttributeError: The method 'first' does not exist");
const secondError = odoo("ERROR", "odoo.http: Exception during request handling, again.");
const debug = odoo("DEBUG", "odoo.modules: loading");

/** The lines shown, oldest first. */
const shown = () => [...document.querySelectorAll("[data-line]")].map((line) => line.textContent);
const log = () => screen.getByRole("log", { name: "Odoo log" });
const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

async function renderLog(lines: string[], cursor: string | null = null) {
  vi.useFakeTimers();
  get.mockResolvedValue(answer(lines, cursor));
  const view = render(<InstanceLog teamId="t1" instanceId="k3x9m2pa" />);
  await tick();
  return view;
}

test("shows the newest 200 lines, oldest first, asks again every 2 seconds, adds only the new ones, and stops when closed", async () => {
  vi.useFakeTimers();
  get.mockResolvedValueOnce(answer([startup, request], "s=1"));
  get.mockResolvedValueOnce(answer([startup, request, warning], "s=1"));
  const { unmount } = render(<InstanceLog teamId="t1" instanceId="k3x9m2pa" />);
  expect(log().textContent).toContain("Loading the log…");
  await tick();
  expect(get).toHaveBeenCalledWith(LOG, { params: { path, query: { lines: 200 } } });
  expect(shown()).toEqual([startup, request]);
  const [first] = document.querySelectorAll("[data-line]");

  await tick(1999);
  expect(get).toHaveBeenCalledTimes(1);
  await tick(1);
  expect(get).toHaveBeenCalledTimes(2);
  expect(shown()).toEqual([startup, request, warning]);
  // The lines already shown stay as they were.
  expect(document.querySelector("[data-line]")).toBe(first);
  expect(screen.getByText("Following new lines")).toBeDefined();

  unmount();
  await tick(10_000);
  expect(get).toHaveBeenCalledTimes(2);
});

test("shows the API's error and keeps asking", async () => {
  vi.useFakeTimers();
  get.mockResolvedValueOnce({ error: { message: "Could not read the log from the server" }, response: { status: 503 } });
  get.mockResolvedValue(answer([startup]));
  render(<InstanceLog teamId="t1" instanceId="k3x9m2pa" />);
  await tick();
  expect(screen.getByRole("alert").textContent).toBe("Could not read the log from the server");
  await tick(2000);
  expect(screen.queryByRole("alert")).toBeNull();
  expect(shown()).toEqual([startup]);
});

test("each level's word has its own color, error lines are tinted, and a traceback goes with its error", async () => {
  await renderLog([debug, request, warning, firstError, traceback]);
  const lines = [...document.querySelectorAll<HTMLElement>("[data-line]")];
  expect(lines.map((line) => line.dataset.level)).toEqual(["debug", "info", "warning", "error", "error"]);
  const word = (index: number) => lines[index].querySelector("span")!;
  expect([0, 1, 2, 3].map((index) => [word(index).textContent, word(index).className.match(/text-[\w-]+$/)?.[0]])).toEqual([
    ["DEBUG", "text-muted-foreground"],
    ["INFO", "text-status-good-text"],
    ["WARNING", "text-status-warning-text"],
    ["ERROR", "text-status-critical-text"],
  ]);
  expect(lines[3].className).toContain("bg-status-critical-surface");
  expect(lines[4].className).toContain("bg-status-critical-surface");
  expect(lines[4].querySelector("span")).toBeNull();
});

test("the level filter shows a level and the louder ones", async () => {
  await renderLog([debug, request, warning, firstError, traceback]);
  const level = screen.getByRole("combobox", { name: "Level" });
  expect(within(level).getAllByRole("option").map((option) => option.textContent)).toEqual([
    "All levels",
    "Info and above",
    "Warnings and above",
    "Errors only",
  ]);
  fireEvent.change(level, { target: { value: "error" } });
  expect(shown()).toEqual([firstError, traceback]);
  fireEvent.change(level, { target: { value: "warning" } });
  expect(shown()).toEqual([warning, firstError, traceback]);
  fireEvent.change(level, { target: { value: "debug" } });
  expect(shown()).toHaveLength(5);
});

test("previous and next error, by button or N and n, highlight it, pause following and count; Resume goes back to the end", async () => {
  await renderLog([startup, firstError, traceback, request, secondError]);
  const status = within(screen.getByRole("group", { name: "Errors" })).getByRole("status");
  expect(status.textContent).toBe("2 errors");
  const current = () => document.querySelector("[data-current]")?.textContent;

  // From the end of the log, up is the newest error.
  fireEvent.keyDown(document.body, { key: "N", shiftKey: true });
  expect(current()).toBe(secondError);
  expect(document.querySelector("[data-current]")!.getAttribute("aria-current")).toBe("true");
  expect(status.textContent).toBe("Error 2 of 2");
  expect(screen.getByText("Paused")).toBeDefined();

  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Previous error" })));
  expect(current()).toBe(firstError);
  expect(status.textContent).toBe("Error 1 of 2");
  fireEvent.keyDown(document.body, { key: "n" });
  expect(current()).toBe(secondError);
  // Around the end, as a search goes.
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Next error" })));
  expect(current()).toBe(firstError);

  // Not while typing in the search.
  fireEvent.keyDown(screen.getByRole("searchbox", { name: "Search the log" }), { key: "n" });
  expect(current()).toBe(firstError);

  // Paused: no more asking until Resume.
  const asked = get.mock.calls.length;
  await tick(6000);
  expect(get).toHaveBeenCalledTimes(asked);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Resume" })));
  await tick();
  expect(get).toHaveBeenCalledTimes(asked + 1);
  expect(current()).toBeUndefined();
  expect(screen.getByText("Following new lines")).toBeDefined();
});

test("without errors the jumps are disabled", async () => {
  await renderLog([startup, request]);
  expect(screen.getByRole("button", { name: "Next error" })).toHaveProperty("disabled", true);
  expect(within(screen.getByRole("group", { name: "Errors" })).getByRole("status").textContent).toBe("No errors");
});

test("the search runs on the server once typing stops, from the newest lines again; its clear button ends it", async () => {
  await renderLog([startup, request, firstError]);
  get.mockResolvedValue(answer([firstError]));
  fireEvent.change(screen.getByRole("searchbox", { name: "Search the log" }), { target: { value: " exception " } });
  await tick(399);
  expect(get.mock.calls.some(([, options]) => options.params.query.grep)).toBe(false);
  await tick(1);
  await tick();
  expect(get).toHaveBeenLastCalledWith(LOG, { params: { path, query: { lines: 200, grep: "exception" } } });
  expect(shown()).toEqual([firstError]);

  get.mockResolvedValue(answer([]));
  fireEvent.change(screen.getByRole("searchbox", { name: "Search the log" }), { target: { value: "nothing" } });
  await tick(400);
  await tick();
  expect(log().textContent).toContain("No line matches the search.");

  get.mockResolvedValue(answer([startup, request, firstError]));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Clear search" })));
  await tick();
  expect(get).toHaveBeenLastCalledWith(LOG, { params: { path, query: { lines: 200 } } });
  expect(shown()).toEqual([startup, request, firstError]);
});

test("a search that isn't a regular expression shows the API's refusal and isn't asked again", async () => {
  await renderLog([startup]);
  get.mockResolvedValue({ error: { message: "grep is not a valid regular expression: Bad pattern" }, response: { status: 400 } });
  fireEvent.change(screen.getByRole("searchbox", { name: "Search the log" }), { target: { value: "(" } });
  await tick(400);
  await tick();
  expect(screen.getByRole("alert").textContent).toBe("grep is not a valid regular expression: Bad pattern");
  const asked = get.mock.calls.length;
  await tick(6000);
  expect(get).toHaveBeenCalledTimes(asked);
});

test("Load older fetches 2000 lines before the oldest shown and puts them on top, until the start of the log", async () => {
  await renderLog([request, firstError], "s=cursor;i=1");
  get.mockResolvedValueOnce(answer([startup, warning], null));
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Load older" })));
  await tick();
  expect(get).toHaveBeenCalledWith(LOG, { params: { path, query: { lines: 2000, before: "s=cursor;i=1" } } });
  expect(shown()).toEqual([startup, warning, request, firstError]);
  expect(screen.queryByRole("button", { name: "Load older" })).toBeNull();
  expect(log().textContent).toContain("The start of the log.");
});

test("wrapping is on until turned off, and the choice is remembered", async () => {
  const { unmount } = await renderLog([startup]);
  const wrap = screen.getByRole("button", { name: "Wrap lines" });
  expect(wrap.getAttribute("aria-pressed")).toBe("true");
  expect(log().hasAttribute("data-wrap")).toBe(true);
  expect(document.querySelector("[data-line]")!.className).toContain("whitespace-pre-wrap");

  await act(async () => fireEvent.click(wrap));
  expect(log().hasAttribute("data-wrap")).toBe(false);
  expect(document.querySelector("[data-line]")!.className).not.toContain("whitespace-pre-wrap");
  unmount();

  await renderLog([startup]);
  expect(screen.getByRole("button", { name: "Wrap lines" }).getAttribute("aria-pressed")).toBe("false");
});

test("Download offers the last hour, 24 hours or 7 days as files", async () => {
  await renderLog([startup]);
  await act(async () => fireEvent.click(screen.getByRole("button", { name: "Download" })));
  const items = screen.getAllByRole("menuitem");
  expect(items.map((item) => [item.textContent, item.getAttribute("href"), item.hasAttribute("download")])).toEqual([
    ["Last hour", "/api/teams/t1/instances/k3x9m2pa/log/download?range=1h", true],
    ["Last 24 hours", "/api/teams/t1/instances/k3x9m2pa/log/download?range=24h", true],
    ["Last 7 days", "/api/teams/t1/instances/k3x9m2pa/log/download?range=7d", true],
  ]);
});

test("the hint says what the search takes, and in the cluster where the log comes from", async () => {
  const { unmount } = await renderLog([startup]);
  const hint = () => {
    const search = screen.getByRole("searchbox", { name: "Search the log" });
    return document.getElementById(search.getAttribute("aria-describedby")!)!.textContent;
  };
  expect(hint()).toBe("The search takes a regular expression.");
  unmount();
  render(<InstanceLog teamId="t1" instanceId="k3x9m2pa" cluster />);
  await tick();
  expect(hint()).toMatch(/^From the pods running now: .* is gone\. The search takes plain text\.$/);
});

test("in the cluster: without a pod there is no log, and it says so until the next pod's comes", async () => {
  vi.useFakeTimers();
  const pods = (names: string[], lines: string[]) => ({ data: { lines, cursor: null, pods: names }, response: { status: 200 } });
  get.mockResolvedValueOnce(pods(["shop-1"], [startup]));
  get.mockResolvedValueOnce(pods([], []));
  get.mockResolvedValueOnce(pods(["shop-2"], []));
  get.mockResolvedValue(pods(["shop-2"], [request]));
  render(<InstanceLog teamId="t1" instanceId="k3x9m2pa" cluster />);
  await tick();
  expect(shown()).toEqual([startup]);
  await tick(2000);
  expect(shown()).toEqual([]);
  expect(log().textContent).toBe("No pod of this instance is running, so there is no log to show.");
  await tick(2000);
  expect(log().textContent).toBe("The log is empty.");
  await tick(2000);
  expect(shown()).toEqual([request]);
});
