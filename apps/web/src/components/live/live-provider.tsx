"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useEffectEvent, type ReactNode } from "react";
import type { paths } from "@/lib/api/schema";
import { emitLiveEvent, setLiveStatus } from "./use-live-events";

// The event stream is read with EventSource, which the typed client cannot do; the
// path is still checked against the generated schema (docs/api/events.md).
const EVENTS = "/teams/{teamId}/events" satisfies keyof paths;

/** Page refreshes come at most this often, however many events arrive. */
const REFRESH_EVERY = 1000;

/**
 * The header says Reconnecting only once the stream has been down this long: a
 * normal reopen (the tab shown again, a dev server restarting) stays Live.
 */
const RECONNECTING_AFTER = 2000;

/**
 * Keeps the current page live: one stream of the team's events while the tab is
 * visible, closed while it is hidden. Each `activity` or `changed` event refreshes
 * the page (`router.refresh()`, which keeps typed text, open dialogs and shells),
 * at most once a second; after a reconnect it refreshes once, since missed
 * `changed` frames are not replayed. The stream follows the team alone: a
 * navigation within it, which re-renders the provider, keeps it open.
 *
 * Its state lives in a small store (use-live-events.ts), so it wraps nothing:
 * `useLiveStatus` and `useLiveEvents` work anywhere under (app)/layout.tsx.
 */
export function LiveProvider({ teamId, children }: { teamId: string; children?: ReactNode }) {
  const router = useRouter();
  const refreshPage = useEffectEvent(() => router.refresh());
  useEffect(() => connect(teamId, () => refreshPage()), [teamId]);
  return children;
}

/** The provider for the team in the URL, if any. Reads the URL: render it under Suspense. */
export function TeamLiveProvider() {
  const { teamId } = useParams<{ teamId?: string }>();
  return teamId ? <LiveProvider teamId={teamId} /> : null;
}

/** Opens the team's stream and keeps it open while the tab is visible; returns the cleanup. */
function connect(teamId: string, refreshPage: () => void) {
  const url = `/api${EVENTS.replace("{teamId}", encodeURIComponent(teamId))}`;
  let source: EventSource | undefined;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let lastId: string | undefined; // the stream's position: where a new stream resumes
  let missed = false; // the page may have missed something: refresh on the next open
  let failures = 0;

  // Live once open; Reconnecting only if it stays down for RECONNECTING_AFTER.
  let slow: ReturnType<typeof setTimeout> | undefined;
  function down() {
    slow ??= setTimeout(() => setLiveStatus("reconnecting"), RECONNECTING_AFTER);
  }
  function up() {
    clearTimeout(slow);
    slow = undefined;
    setLiveStatus("live");
  }

  // The first refresh at once, the rest of a burst together a second after it.
  let refreshedAt = -Infinity;
  let pending: ReturnType<typeof setTimeout> | undefined;
  function refresh() {
    if (pending) return;
    pending = setTimeout(
      () => {
        pending = undefined;
        refreshedAt = Date.now();
        refreshPage();
      },
      Math.max(0, refreshedAt + REFRESH_EVERY - Date.now()),
    );
  }

  function open() {
    retry = undefined;
    const stream = new EventSource(lastId ? `${url}?after=${encodeURIComponent(lastId)}` : url);
    source = stream;
    const position = (event: MessageEvent) => {
      if (event.lastEventId) lastId = event.lastEventId;
    };

    stream.onopen = () => {
      failures = 0;
      up();
      if (missed) {
        missed = false;
        emitLiveEvent({ type: "reset" });
        refresh();
      }
    };
    stream.addEventListener("ready", position);
    stream.addEventListener("activity", (event) => {
      position(event);
      emitLiveEvent({ type: "activity", activity: JSON.parse(event.data) });
      refresh();
    });
    stream.addEventListener("changed", (event) => {
      emitLiveEvent({ type: "changed", ...JSON.parse(event.data) });
      refresh();
    });
    stream.addEventListener("reset", (event) => {
      position(event);
      emitLiveEvent({ type: "reset" });
      refresh();
    });
    stream.onerror = () => {
      missed = true;
      down();
      // A dropped connection: EventSource reconnects by itself, with Last-Event-ID.
      // A refused one (404, 429, 503) stays closed: open a new stream after a pause.
      if (stream.readyState !== EventSource.CLOSED) return;
      source = undefined;
      failures += 1;
      retry = setTimeout(open, Math.min(30_000, 1000 * 2 ** failures));
    };
  }

  function close() {
    clearTimeout(retry);
    retry = undefined;
    source?.close();
    source = undefined;
  }

  function onVisibilityChange() {
    if (document.visibilityState === "visible") {
      if (!source && !retry) {
        open();
        down();
      }
      return;
    }
    // Over HTTP/1.1 a browser holds 6 connections per origin: hidden tabs give theirs back.
    // Nobody sees the header meanwhile, so it keeps what it said.
    close();
    clearTimeout(slow);
    slow = undefined;
    missed = true;
  }

  if (document.visibilityState === "visible") {
    open();
    down();
  } else missed = true; // a page loaded in a background tab ages until it is shown
  document.addEventListener("visibilitychange", onVisibilityChange);
  return () => {
    document.removeEventListener("visibilitychange", onVisibilityChange);
    close();
    clearTimeout(pending);
    clearTimeout(slow);
    setLiveStatus(null);
  };
}
