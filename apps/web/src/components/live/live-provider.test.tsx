import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import type { components } from "@/lib/api/schema";
import { LiveIndicator } from "./live-indicator";
import { LiveProvider } from "./live-provider";
import { useLiveEvents, type LiveEvent } from "./use-live-events";

type Activity = components["schemas"]["ActivityDto"];

const { router } = vi.hoisted(() => ({ router: { refresh: vi.fn() } }));
// A new router object on every render, as a navigation may give: the stream must not care.
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: router.refresh }) }));

class FakeEventSource {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSED = 2;
  static all: FakeEventSource[] = [];
  listeners: Record<string, ((event: { data: string; lastEventId: string }) => void)[]> = {};
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  readyState = FakeEventSource.CONNECTING;
  closed = false;
  constructor(public url: string) {
    FakeEventSource.all.push(this);
  }
  addEventListener(type: string, listener: (event: { data: string; lastEventId: string }) => void) {
    (this.listeners[type] ??= []).push(listener);
  }
  close() {
    this.closed = true;
    this.readyState = FakeEventSource.CLOSED;
  }
  open() {
    act(() => {
      this.readyState = FakeEventSource.OPEN;
      this.onopen?.();
    });
  }
  /** A network error leaves it CONNECTING (it retries); a refused stream leaves it CLOSED. */
  fail(readyState: number) {
    act(() => {
      this.readyState = readyState;
      this.onerror?.();
    });
  }
  emit(type: string, data: object, id = "") {
    act(() => this.listeners[type]?.forEach((listener) => listener({ data: JSON.stringify(data), lastEventId: id })));
  }
}

const visibility = { state: "visible" as DocumentVisibilityState };
function setVisibility(state: DocumentVisibilityState) {
  visibility.state = state;
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
}

const activity = (fields: Partial<Activity>): Activity => ({
  id: "1",
  kind: "build.succeeded",
  message: "Build of main on Shop succeeded",
  link: null,
  projectId: null,
  branch: null,
  instanceId: null,
  relatedInstanceId: null,
  serverId: null,
  actor: null,
  createdAt: "2026-12-08T12:14:22.363Z",
  ...fields,
});

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal("EventSource", FakeEventSource);
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => visibility.state });
});
afterEach(() => {
  cleanup();
  FakeEventSource.all = [];
  visibility.state = "visible";
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function Probe({ seen }: { seen: LiveEvent[] }) {
  useLiveEvents((event) => seen.push(event));
  return null;
}

test("refreshes at most once a second for a burst of events", () => {
  const seen: LiveEvent[] = [];
  render(
    <LiveProvider teamId="t1">
      <Probe seen={seen} />
    </LiveProvider>,
  );
  const source = FakeEventSource.all[0];
  expect(source.url).toBe("/api/teams/t1/events");
  source.open();
  act(() => vi.advanceTimersByTime(5000));
  expect(router.refresh).not.toHaveBeenCalled(); // the page was just rendered

  for (const id of ["41", "42", "43"]) source.emit("activity", activity({ id }), id);
  source.emit("changed", { kind: "instance", id: "k3x9m2pa" });
  act(() => vi.advanceTimersByTime(0));
  expect(router.refresh).toHaveBeenCalledTimes(1);

  // More within the second: one refresh when it is over, not before.
  act(() => vi.advanceTimersByTime(300));
  source.emit("changed", { kind: "build", id: "b1", projectId: "p1" });
  source.emit("changed", { kind: "build", id: "b1", projectId: "p1" });
  act(() => vi.advanceTimersByTime(699));
  expect(router.refresh).toHaveBeenCalledTimes(1);
  act(() => vi.advanceTimersByTime(1));
  expect(router.refresh).toHaveBeenCalledTimes(2);
  act(() => vi.advanceTimersByTime(5000));
  expect(router.refresh).toHaveBeenCalledTimes(2);

  // Pages and components hear every event, as it comes.
  expect(seen).toHaveLength(6);
  expect(seen[0]).toEqual({ type: "activity", activity: activity({ id: "41" }) });
  expect(seen[3]).toEqual({ type: "changed", kind: "instance", id: "k3x9m2pa" });
  expect(seen[4]).toEqual({ type: "changed", kind: "build", id: "b1", projectId: "p1" });
});

test("closes the stream when the tab is hidden and refreshes once when it is shown again", () => {
  const seen: LiveEvent[] = [];
  render(
    <LiveProvider teamId="t1">
      <Probe seen={seen} />
    </LiveProvider>,
  );
  const first = FakeEventSource.all[0];
  first.open();
  first.emit("ready", {}, "40");
  first.emit("activity", activity({ id: "41" }), "41");
  act(() => vi.advanceTimersByTime(5000));
  router.refresh.mockClear();
  seen.length = 0;

  setVisibility("hidden");
  expect(first.closed).toBe(true);
  act(() => vi.advanceTimersByTime(60_000));
  expect(FakeEventSource.all).toHaveLength(1); // nothing opens while hidden

  setVisibility("visible");
  const second = FakeEventSource.all[1];
  expect(second.url).toBe("/api/teams/t1/events?after=41"); // resumes after the last activity seen
  second.open();
  // Missed activity is replayed; missed "changed" frames are not, so the page reloads once.
  second.emit("activity", activity({ id: "42" }), "42");
  act(() => vi.advanceTimersByTime(5000));
  expect(router.refresh).toHaveBeenCalledTimes(1);
  // Components that load their own data hear "reset" first, then the replay.
  expect(seen.map((event) => event.type)).toEqual(["reset", "activity"]);
});

test("shows Reconnecting on error and Live on open", () => {
  const { unmount } = render(
    <>
      <LiveProvider teamId="t1" />
      <LiveIndicator />
    </>,
  );
  expect(screen.queryByRole("status")).toBeNull(); // nothing until the stream answers

  const source = FakeEventSource.all[0];
  source.open();
  expect(screen.getByRole("status").textContent).toBe("Live");

  // A dropped connection: EventSource reconnects by itself, with Last-Event-ID. Once it
  // has been down for 2 seconds, the header says so.
  source.emit("ready", {}, "7");
  source.fail(FakeEventSource.CONNECTING);
  act(() => vi.advanceTimersByTime(2000));
  expect(screen.getByRole("status").textContent).toBe("Reconnecting");
  source.open();
  expect(screen.getByRole("status").textContent).toBe("Live");

  // A refused stream (404, 429, 503) stays closed: a new one opens after a pause.
  source.fail(FakeEventSource.CLOSED);
  act(() => vi.advanceTimersByTime(1999));
  expect(FakeEventSource.all).toHaveLength(1);
  act(() => vi.advanceTimersByTime(1));
  expect(screen.getByRole("status").textContent).toBe("Reconnecting");
  expect(FakeEventSource.all).toHaveLength(2);
  expect(FakeEventSource.all[1].url).toBe("/api/teams/t1/events?after=7");
  FakeEventSource.all[1].open();
  expect(screen.getByRole("status").textContent).toBe("Live");

  unmount();
  expect(FakeEventSource.all[1].closed).toBe(true);
});

test("keeps one stream while the team's pages change, and opens another for another team", () => {
  const { rerender } = render(<LiveProvider teamId="t1">Projects</LiveProvider>);
  const first = FakeEventSource.all[0];
  first.open();
  // A navigation re-renders the provider, with a new router object: the stream stays.
  rerender(<LiveProvider teamId="t1">Servers</LiveProvider>);
  rerender(<LiveProvider teamId="t1">Activity</LiveProvider>);
  act(() => vi.advanceTimersByTime(10_000));
  expect(FakeEventSource.all).toHaveLength(1);
  expect(first.closed).toBe(false);

  rerender(<LiveProvider teamId="t2">Projects</LiveProvider>);
  expect(first.closed).toBe(true);
  expect(FakeEventSource.all.map((source) => source.url)).toEqual(["/api/teams/t1/events", "/api/teams/t2/events"]);
});

test("a short drop and a reopen after the tab was hidden never show Reconnecting", () => {
  render(
    <>
      <LiveProvider teamId="t1" />
      <LiveIndicator />
    </>,
  );
  const status = () => screen.getByRole("status").textContent;
  FakeEventSource.all[0].open();
  expect(status()).toBe("Live");

  // Down for less than 2 seconds: still Live, then Live again.
  FakeEventSource.all[0].fail(FakeEventSource.CONNECTING);
  act(() => vi.advanceTimersByTime(1900));
  expect(status()).toBe("Live");
  FakeEventSource.all[0].open();
  act(() => vi.advanceTimersByTime(10_000));
  expect(status()).toBe("Live");

  // Hidden, then shown: the stream closes and reopens, and the header stays Live.
  setVisibility("hidden");
  expect(FakeEventSource.all[0].closed).toBe(true);
  act(() => vi.advanceTimersByTime(60_000));
  expect(status()).toBe("Live");
  setVisibility("visible");
  act(() => vi.advanceTimersByTime(1500));
  expect(status()).toBe("Live");
  FakeEventSource.all[1].open();
  act(() => vi.advanceTimersByTime(10_000));
  expect(status()).toBe("Live");

  // A reopen that takes longer than 2 seconds does say so.
  setVisibility("hidden");
  setVisibility("visible");
  act(() => vi.advanceTimersByTime(2000));
  expect(status()).toBe("Reconnecting");
  FakeEventSource.all[2].open();
  expect(status()).toBe("Live");
});
