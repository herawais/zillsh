"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { Panel, panelRow, panelRows } from "@/components/kit/panel";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";
import { cn, shortTimeAgo } from "@/lib/utils";
import { useLiveEvents } from "./use-live-events";

type Activity = components["schemas"]["ActivityDto"];

/** A dot beside each row, a supplement to the message's own words. */
function dotOf(kind: Activity["kind"]) {
  if (kind.endsWith("failed") || kind === "server.unreachable") return "bg-status-critical";
  if (
    kind.endsWith("succeeded") ||
    kind === "instance.restarted" ||
    kind === "settings.applied" ||
    kind === "server.recovered" ||
    kind === "alert.resolved"
  )
    return "bg-status-good";
  if (kind === "alert.raised") return "bg-status-warning";
  return "bg-status-neutral";
}

/** Whether activity id `a` is newer than `b`: they are 64-bit numbers, as strings. */
const newer = (a: string, b: string) => (a.length === b.length ? a > b : a.length > b.length);

/**
 * What happened lately, newest first: the team's or an instance's
 * (`instanceId`), as the API filters them (docs/api/events.md). For
 * a page's aside: the latest `limit` rows, updated as activity arrives, and "View
 * all", which opens the team's Activity filtered the same way.
 */
export function ActivityFeed({
  teamId,
  instanceId,
  limit = 10,
  title = "Activity",
}: {
  teamId: string;
  instanceId?: string;
  limit?: number;
  title?: string;
}) {
  const key = `${teamId} ${instanceId} ${limit}`;
  // `since`: the newest id of the first list, so rows that arrive later stand out.
  const [list, setList] = useState<{ key: string; rows?: Activity[]; since?: string; failed?: boolean }>();
  const requests = useRef(0);
  const burst = useRef<ReturnType<typeof setTimeout>>(undefined);

  const load = useCallback(async () => {
    const request = ++requests.current;
    const { data } = await api
      .GET("/teams/{teamId}/activity", {
        params: { path: { teamId }, query: { instanceId, limit } },
      })
      .catch(() => ({ data: undefined }));
    if (request !== requests.current) return; // a newer request is on its way
    setList((previous) => {
      const same = previous?.key === key ? previous : undefined;
      if (!data) return { key, rows: same?.rows, since: same?.since, failed: !same?.rows };
      return { key, rows: data, since: same?.since ?? data[0]?.id ?? "0" };
    });
  }, [key, teamId, instanceId, limit]);

  useEffect(() => {
    const first = setTimeout(load); // after the effect, not inside it
    return () => clearTimeout(first);
  }, [load]);
  useEffect(() => () => clearTimeout(burst.current), []);

  // A reconnect replays missed rows one by one: one request for the whole burst.
  useLiveEvents((event) => {
    if (event.type === "changed") return;
    clearTimeout(burst.current);
    burst.current = setTimeout(load, 200);
  });

  const current = list?.key === key ? list : undefined;
  const filter = instanceId ? `?instanceId=${instanceId}` : "";

  return (
    <Panel
      title={title}
      busy={!current?.rows && !current?.failed}
      action={
        <Link
          href={`/teams/${teamId}/activity${filter}`}
          aria-label="View all activity"
          className="text-xs font-medium text-primary underline-offset-4 hover:underline"
        >
          View all
        </Link>
      }
    >
      {current?.rows ? (
        current.rows.length === 0 ? (
          <p className="text-muted-foreground">No activity yet.</p>
        ) : (
          <ActivityItems rows={current.rows} since={current.since} />
        )
      ) : current?.failed ? (
        <p className="text-muted-foreground">Activity could not be loaded.</p>
      ) : (
        <div aria-label="Loading activity" className="flex flex-col gap-2">
          <Skeleton className="h-7" />
          <Skeleton className="h-7" />
          <Skeleton className="h-7" />
        </div>
      )}
    </Panel>
  );
}

/**
 * Activity rows in a panel, newest first, 36px each: a dot, the message (a link
 * when it has one), then a short time ("5 min"), so the message keeps the room.
 * The row's title holds the whole message, who did it and when; screen readers
 * hear who too. Rows newer than `since` slide in. Shared by the feed and the
 * team's Overview, which gets its last 10 with the rest of the dashboard.
 */
export function ActivityItems({ rows, since }: { rows: Activity[]; since?: string }) {
  return (
    <ol className={panelRows}>
      {rows.map((row) => {
        const when = new Date(row.createdAt).toLocaleString("en");
        return (
          <li
            key={row.id}
            title={`${row.message}\n${row.actor ? `${row.actor.name}, ` : ""}${when}`}
            className={cn(
              panelRow,
              since !== undefined &&
                newer(row.id, since) &&
                "motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-1",
            )}
          >
            <span aria-hidden className={cn("size-1.5 shrink-0 rounded-full", dotOf(row.kind))} />
            {row.link ? (
              <Link href={row.link} className="min-w-0 flex-1 truncate hover:underline">
                {row.message}
              </Link>
            ) : (
              <span className="min-w-0 flex-1 truncate">{row.message}</span>
            )}
            <span className="shrink-0 text-xs whitespace-nowrap text-muted-foreground tabular-nums">
              {row.actor && <span className="sr-only">{row.actor.name}, </span>}
              <time dateTime={row.createdAt}>{shortTimeAgo(row.createdAt)}</time>
            </span>
          </li>
        );
      })}
    </ol>
  );
}
