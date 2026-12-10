"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";
import { cn, timeAgo } from "@/lib/utils";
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
  const headingId = useId();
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
    <section aria-labelledby={headingId} className="flex flex-col gap-3 rounded-xl border bg-card p-5">
      <h2 id={headingId} className="text-[15px] font-semibold">
        {title}
      </h2>
      {current?.rows ? (
        current.rows.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">No activity yet.</p>
        ) : (
          <ActivityItems rows={current.rows} since={current.since} />
        )
      ) : current?.failed ? (
        <p className="text-[13px] text-muted-foreground">Activity could not be loaded.</p>
      ) : (
        <div aria-label="Loading activity" className="flex flex-col gap-3">
          <Skeleton className="h-9" />
          <Skeleton className="h-9" />
          <Skeleton className="h-9" />
        </div>
      )}
      <Link
        href={`/teams/${teamId}/activity${filter}`}
        aria-label="View all activity"
        className="self-start text-[13px] font-semibold text-primary underline-offset-4 hover:underline"
      >
        View all
      </Link>
    </section>
  );
}

/**
 * Activity rows, newest first: a dot, the message (a link when it has one), who
 * and when. Rows newer than `since` slide in. Shared by the feed and the team's
 * Overview, which gets its last 10 with the rest of the dashboard.
 */
export function ActivityItems({ rows, since }: { rows: Activity[]; since?: string }) {
  return (
    <ol className="flex flex-col">
      {rows.map((row) => (
        <li
          key={row.id}
          className={cn(
            "flex gap-3 border-t py-2.5 first:border-t-0 first:pt-0",
            since !== undefined &&
              newer(row.id, since) &&
              "motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-top-1",
          )}
        >
          <span aria-hidden className={cn("mt-1.5 size-2 shrink-0 rounded-full", dotOf(row.kind))} />
          <div className="flex min-w-0 flex-col gap-0.5">
            {row.link ? (
              <Link href={row.link} className="break-words hover:underline">
                {row.message}
              </Link>
            ) : (
              <span className="break-words">{row.message}</span>
            )}
            <span className="text-xs text-muted-foreground">
              {row.actor && `${row.actor.name}, `}
              <time dateTime={row.createdAt} title={new Date(row.createdAt).toLocaleString("en")}>
                {timeAgo(row.createdAt)}
              </time>
            </span>
          </div>
        </li>
      ))}
    </ol>
  );
}
