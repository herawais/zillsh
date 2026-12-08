import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { InstanceShell } from "./instance-shell";

type FakeTerminal = {
  written: Uint8Array[];
  disposed: boolean;
  size?: [number, number];
  type: (data: string) => void;
};

const { post, del, terminals } = vi.hoisted(() => ({
  post: vi.fn(),
  del: vi.fn(),
  terminals: [] as FakeTerminal[],
}));
vi.mock("@/lib/api/client", () => ({ api: { POST: post, DELETE: del } }));

// xterm.js needs a real browser; this stands in for it and records what it is given.
vi.mock("@xterm/xterm", () => ({
  Terminal: class {
    written: Uint8Array[] = [];
    disposed = false;
    size?: [number, number];
    private listener?: (data: string) => void;
    constructor() {
      terminals.push(this);
    }
    loadAddon() {}
    open() {}
    focus() {}
    onBinary() {}
    resize(cols: number, rows: number) {
      this.size = [cols, rows];
    }
    onData(listener: (data: string) => void) {
      this.listener = listener;
    }
    write(data: Uint8Array) {
      this.written.push(data);
    }
    dispose() {
      this.disposed = true;
    }
    type(data: string) {
      this.listener?.(data);
    }
  },
}));
vi.mock("@xterm/addon-fit", () => ({
  FitAddon: class {
    proposeDimensions() {
      return { cols: 100, rows: 30 };
    }
  },
}));

class FakeEventSource {
  static all: FakeEventSource[] = [];
  listeners: Record<string, (event: { data: string }) => void> = {};
  onerror: (() => void) | null = null;
  closed = false;
  constructor(public url: string) {
    FakeEventSource.all.push(this);
  }
  addEventListener(type: string, listener: (event: { data: string }) => void) {
    this.listeners[type] = listener;
  }
  close() {
    this.closed = true;
  }
  emit(type: string, data: object) {
    act(() => this.listeners[type]({ data: JSON.stringify(data) }));
  }
}

const team = { teamId: "t1", instanceId: "k3x9m2pa" };
const session = { ...team, sessionId: "s1" };
const SHELL = "/teams/{teamId}/instances/{instanceId}/shell";
const INPUT = "/teams/{teamId}/instances/{instanceId}/shell/{sessionId}/input";
const CLOSE = "/teams/{teamId}/instances/{instanceId}/shell/{sessionId}";

beforeEach(() => {
  vi.stubGlobal("EventSource", FakeEventSource);
  post.mockImplementation(async (path: string) =>
    path === SHELL
      ? { data: { sessionId: "s1" }, response: { status: 201 } }
      : { response: { status: 204 } },
  );
  del.mockResolvedValue({ response: { status: 204 } });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  FakeEventSource.all = [];
  terminals.length = 0;
});

const inputs = () =>
  post.mock.calls
    .filter(([path]) => path === INPUT)
    .map(([, options]) => atob(options.body.data));

test("opens a session at the terminal's size, shows its output and sends keystrokes as base64", async () => {
  render(<InstanceShell {...team} />);

  await waitFor(() => expect(FakeEventSource.all).toHaveLength(1));
  expect(post).toHaveBeenCalledWith(SHELL, { params: { path: team }, body: { cols: 100, rows: 30 } });
  expect(terminals[0].size).toEqual([100, 30]);
  const stream = FakeEventSource.all[0];
  expect(stream.url).toBe("/api/teams/t1/instances/k3x9m2pa/shell/s1/output?offset=0");

  // Output arrives as base64 bytes; UTF-8 is decoded by the terminal.
  const bytes = new TextEncoder().encode("zill_k3x9m2pa ✓\r\n");
  stream.emit("output", { data: btoa(String.fromCharCode(...bytes)), offset: bytes.length });
  expect(new TextDecoder().decode(terminals[0].written[0])).toBe("zill_k3x9m2pa ✓\r\n");

  terminals[0].type("whoami\r");
  await waitFor(() => expect(inputs()).toEqual(["whoami\r"]));
  expect(post).toHaveBeenCalledWith(INPUT, {
    params: { path: session },
    body: { data: btoa("whoami\r") },
  });
});

test("splits a paste larger than 64 KB, and keeps keystrokes in order", async () => {
  render(<InstanceShell {...team} />);
  await waitFor(() => expect(FakeEventSource.all).toHaveLength(1));

  terminals[0].type("a".repeat(70_000));
  terminals[0].type("b");
  await waitFor(() => expect(inputs()).toHaveLength(2));
  const [first, second] = inputs();
  expect(first).toBe("a".repeat(65_536));
  expect(second).toBe("a".repeat(70_000 - 65_536) + "b");
});

test("ends the session when the tab closes, or the page goes away, once", async () => {
  const { unmount } = render(<InstanceShell {...team} />);
  await waitFor(() => expect(FakeEventSource.all).toHaveLength(1));

  window.dispatchEvent(new Event("pagehide"));
  expect(del).toHaveBeenCalledWith(CLOSE, { params: { path: session }, keepalive: true });

  unmount();
  expect(del).toHaveBeenCalledTimes(1);
  expect(FakeEventSource.all[0].closed).toBe(true);
  expect(terminals[0].disposed).toBe(true);
});

test("a tab closed while the session opens still ends it", async () => {
  let answer!: (value: unknown) => void;
  post.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  const { unmount } = render(<InstanceShell {...team} />);
  await waitFor(() => expect(post).toHaveBeenCalled());

  unmount();
  answer({ data: { sessionId: "s1" }, response: { status: 201 } });
  await waitFor(() => expect(del).toHaveBeenCalledWith(CLOSE, { params: { path: session }, keepalive: true }));
  expect(FakeEventSource.all).toHaveLength(0);
});

test("reconnects from the last offset, and offers a new shell once it ends", async () => {
  // Time also passes on its own, so waitFor keeps working; the retry's delay is skipped.
  vi.useFakeTimers({ shouldAdvanceTime: true });
  render(<InstanceShell {...team} />);
  await waitFor(() => expect(FakeEventSource.all).toHaveLength(1));
  const first = FakeEventSource.all[0];
  first.emit("output", { data: btoa("$ "), offset: 2 });

  act(() => first.onerror?.());
  expect(first.closed).toBe(true);
  expect(FakeEventSource.all).toHaveLength(1);
  await act(() => vi.advanceTimersByTimeAsync(1000));
  expect(FakeEventSource.all).toHaveLength(2);
  const second = FakeEventSource.all[1];
  expect(second.url).toBe("/api/teams/t1/instances/k3x9m2pa/shell/s1/output?offset=2");

  second.emit("end", { offset: 2 });
  expect(screen.getByText("The shell has ended.")).toBeDefined();
  fireEvent.click(screen.getByRole("button", { name: "Open a new shell" }));
  await waitFor(() => expect(FakeEventSource.all).toHaveLength(3));
  // The ended session needs no DELETE; a new one was opened.
  expect(del).not.toHaveBeenCalled();
  expect(post.mock.calls.filter(([path]) => path === SHELL)).toHaveLength(2);
});

test("shows the API's refusal", async () => {
  post.mockResolvedValueOnce({
    error: { message: "Developers cannot open a shell on production" },
    response: { status: 403 },
  });
  render(<InstanceShell {...team} />);

  expect((await screen.findByRole("alert")).textContent).toBe(
    "Developers cannot open a shell on production",
  );
  expect(FakeEventSource.all).toHaveLength(0);
});
