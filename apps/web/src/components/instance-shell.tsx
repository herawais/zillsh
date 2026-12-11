"use client";

import type { Terminal } from "@xterm/xterm";
import "@xterm/xterm/css/xterm.css";
import { useEffect, useRef, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api/client";
import { apiErrorMessage } from "@/lib/api/error-message";
import type { paths } from "@/lib/api/schema";

// The event stream is read with EventSource, which the typed client cannot do; the
// path is still checked against the generated schema (docs/api/web-shell.md).
const OUTPUT = "/teams/{teamId}/instances/{instanceId}/shell/{sessionId}/output" satisfies keyof paths;

/** The API takes at most 64 KB of input per request, before encoding. */
const MAX_INPUT = 64 * 1024;

const clamp = (value: number, min: number, max: number) => Math.min(Math.max(Math.trunc(value), min), max);

function toBase64(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

const fromBase64 = (data: string) => Uint8Array.from(atob(data), (char) => char.charCodeAt(0));

type State = { status: "opening" | "open" | "ended" } | { status: "failed"; error: string };

/**
 * A shell on the instance, as its own Linux user, in xterm.js. Output comes from the
 * session's event stream, keystrokes go to its input endpoint as base64. When the tab
 * closes or the page goes away, the session is ended.
 */
export function InstanceShell({ teamId, instanceId }: { teamId: string; instanceId: string }) {
  const screen = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<State>({ status: "opening" });
  // Bumped by "Open a new shell": the effect then starts over with a new session.
  const [generation, setGeneration] = useState(0);

  useEffect(() => {
    const path = { teamId, instanceId };
    let gone = false; // the tab closed or the page went away
    let ended = false; // the shell ended on the server
    let sessionId: string | undefined;
    let terminal: Terminal | undefined;
    let source: EventSource | undefined;
    let retry: ReturnType<typeof setTimeout> | undefined;
    let offset = 0;
    let failures = 0;

    /** Ends the session, once; keepalive lets the request outlive a closing page. */
    let removed = false;
    function remove() {
      if (!sessionId || removed || ended) return;
      removed = true;
      api
        .DELETE("/teams/{teamId}/instances/{instanceId}/shell/{sessionId}", {
          params: { path: { ...path, sessionId } },
          keepalive: true,
        })
        .catch(() => {});
    }

    // Keystrokes are sent one request at a time, so they arrive in the order typed.
    let queue: Uint8Array[] = [];
    let sending = false;
    async function send(bytes: Uint8Array) {
      queue.push(bytes);
      if (sending) return;
      sending = true;
      while (queue.length > 0 && !gone && !ended) {
        const all = new Uint8Array(queue.reduce((length, part) => length + part.length, 0));
        queue.reduce((at, part) => (all.set(part, at), at + part.length), 0);
        queue = all.length > MAX_INPUT ? [all.subarray(MAX_INPUT)] : [];
        const result = await api
          .POST("/teams/{teamId}/instances/{instanceId}/shell/{sessionId}/input", {
            params: { path: { ...path, sessionId: sessionId! } },
            body: { data: toBase64(all.subarray(0, MAX_INPUT)) },
          })
          .catch(() => undefined);
        if (result?.response.status === 409) queue = []; // ended: the stream says so too
      }
      sending = false;
    }

    function connect() {
      const url = OUTPUT.replace("{teamId}", encodeURIComponent(teamId))
        .replace("{instanceId}", encodeURIComponent(instanceId))
        .replace("{sessionId}", encodeURIComponent(sessionId!));
      const stream = new EventSource(`/api${url}?offset=${offset}`);
      source = stream;
      stream.addEventListener("output", (event) => {
        const chunk = JSON.parse(event.data) as { data: string; offset: number };
        terminal?.write(fromBase64(chunk.data));
        offset = chunk.offset;
        failures = 0;
      });
      stream.addEventListener("end", () => {
        stream.close();
        ended = true;
        setState({ status: "ended" });
      });
      // EventSource would reconnect on its own, from the first offset again and so
      // repeat the output: reconnect from the last offset seen instead.
      stream.onerror = () => {
        stream.close();
        if (gone || ended) return;
        failures += 1;
        if (failures > 5) {
          setState({ status: "failed", error: "The connection to the shell was lost." });
          return;
        }
        retry = setTimeout(connect, 1000 * failures);
      };
    }

    async function start() {
      // Loaded in the browser only: xterm.js needs the DOM.
      const [{ Terminal }, { FitAddon }] = await Promise.all([
        import("@xterm/xterm"),
        import("@xterm/addon-fit"),
      ]);
      if (gone || !screen.current) return;
      setState({ status: "opening" });
      terminal = new Terminal({
        cursorBlink: true,
        fontSize: 13,
        // The dashboard's monospace font, from the container's font-mono class.
        fontFamily: getComputedStyle(screen.current).fontFamily,
      });
      const fit = new FitAddon();
      terminal.loadAddon(fit);
      terminal.open(screen.current);
      // The session's size is fixed when it opens (the API cannot resize it), so the
      // terminal takes the size that fits now and keeps it.
      const proposed = fit.proposeDimensions();
      const cols = clamp(proposed?.cols ?? 120, 20, 400);
      const rows = clamp(proposed?.rows ?? 32, 5, 200);
      terminal.resize(cols, rows);

      const opened = await api
        .POST("/teams/{teamId}/instances/{instanceId}/shell", {
          params: { path },
          body: { cols, rows },
        })
        .catch(() => undefined);
      if (!opened?.data) {
        if (!gone) {
          const error = opened ? apiErrorMessage(opened.error) : "The dashboard cannot be reached.";
          setState({ status: "failed", error });
        }
        return;
      }
      sessionId = opened.data.sessionId;
      if (gone) {
        remove(); // the tab closed while the session was opening
        return;
      }

      terminal.onData((data) => send(new TextEncoder().encode(data)));
      terminal.onBinary((data) => send(Uint8Array.from(data, (char) => char.charCodeAt(0))));
      connect();
      terminal.focus();
      setState({ status: "open" });
    }

    start();
    window.addEventListener("pagehide", remove);
    return () => {
      gone = true;
      window.removeEventListener("pagehide", remove);
      clearTimeout(retry);
      source?.close();
      terminal?.dispose();
      remove();
    };
  }, [teamId, instanceId, generation]);

  return (
    // The terminal fills the content's height under the tabs, as it is when the session opens.
    <div className="flex flex-1 flex-col gap-3 py-6">
      {state.status === "opening" && (
        <p role="status" className="text-muted-foreground">
          Opening a shell…
        </p>
      )}
      {state.status === "failed" && (
        <Alert variant="destructive">
          <AlertDescription>{state.error}</AlertDescription>
        </Alert>
      )}
      {state.status === "ended" && (
        <div className="flex flex-wrap items-center gap-3">
          <p role="status" className="text-muted-foreground">
            The shell has ended.
          </p>
          <Button variant="outline" size="sm" onClick={() => setGeneration((value) => value + 1)}>
            Open a new shell
          </Button>
        </div>
      )}
      <div
        ref={screen}
        role="region"
        aria-label="Shell"
        className="min-h-80 flex-1 basis-0 overflow-hidden rounded-lg font-mono"
      />
    </div>
  );
}
