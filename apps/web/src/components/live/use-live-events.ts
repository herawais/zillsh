"use client";

import { useEffect, useEffectEvent, useSyncExternalStore } from "react";
import type { components } from "@/lib/api/schema";

type Activity = components["schemas"]["ActivityDto"];

/**
 * What the team's event stream says (docs/api/events.md). `reset` means "reload
 * what you show": the API sends it after more than 500 missed rows, and the
 * provider sends it after every reconnect, since `changed` frames are not replayed.
 */
export type LiveEvent =
  | { type: "activity"; activity: Activity }
  | { type: "changed"; kind: string; id: string; instanceId?: string }
  | { type: "reset" };

export type LiveStatus = "live" | "reconnecting";

// One stream per tab, shared through this small store: LiveProvider writes it, and
// anything under (app)/layout.tsx reads it, the header included. Only the browser
// changes it (in effects), so the server always renders "no stream".
let status: LiveStatus | null = null;
const statusListeners = new Set<() => void>();
const eventListeners = new Set<(event: LiveEvent) => void>();

/** For LiveProvider: the stream's state, or null when there is none. */
export function setLiveStatus(next: LiveStatus | null) {
  if (next === status) return;
  status = next;
  for (const listener of statusListeners) listener();
}

/** For LiveProvider: hands an event to every `useLiveEvents` handler. */
export function emitLiveEvent(event: LiveEvent) {
  for (const listener of [...eventListeners]) listener(event);
}

function subscribeStatus(listener: () => void) {
  statusListeners.add(listener);
  return () => statusListeners.delete(listener);
}

/**
 * The live connection: "live" while the stream is open, "reconnecting" once it
 * has been down for 2 seconds, null when there is none (outside a team, or before
 * it first answers).
 */
export function useLiveStatus(): LiveStatus | null {
  return useSyncExternalStore(
    subscribeStatus,
    () => status,
    () => null,
  );
}

/**
 * Calls `handler` with every event of the current team's stream, for components
 * that load their own data (the bell, an activity feed). Pages rendered on the
 * server need nothing: the provider refreshes them.
 */
export function useLiveEvents(handler: (event: LiveEvent) => void): void {
  const onEvent = useEffectEvent(handler);
  useEffect(() => {
    const listener = (event: LiveEvent) => onEvent(event);
    eventListeners.add(listener);
    return () => {
      eventListeners.delete(listener);
    };
  }, []);
}
