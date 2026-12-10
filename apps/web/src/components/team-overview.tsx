"use client";

import { CircleCheck } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { InstanceCard } from "@/components/instance-card";
import { CardGrid } from "@/components/kit/card-grid";
import { ListHeading } from "@/components/kit/list-heading";
import { ListPage } from "@/components/kit/list-page";
import { Panel } from "@/components/kit/panel";
import { StatTile, type TileNote } from "@/components/kit/stat-tile";
import { StatusPill } from "@/components/kit/status-pill";
import { ActivityItems } from "@/components/live/activity-feed";
import { useLiveEvents } from "@/components/live/use-live-events";
import { ServersPanel, UpdatesPanel } from "@/components/overview-charts";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";
import { timeAgo } from "@/lib/format";

type Overview = components["schemas"]["OverviewDto"];
type Tiles = components["schemas"]["OverviewTilesDto"];
type Attention = components["schemas"]["AttentionItemDto"];
type Activity = components["schemas"]["ActivityDto"];
type Instance = components["schemas"]["InstanceDto"];

/** Each of the API's lists holds this many rows at most; its total counts them all (T-052). */
const SHOWN = 25;
/** Live events refresh the dashboard at most this often, however many arrive. */
export const REFRESH_EVERY = 5_000;
/** Readings arrive every minute without an event: ask again as often. */
export const READINGS_EVERY = 60_000;

const problems: Record<Attention["kind"], string> = {
  "update.failed": "Update failed",
  "instance.failed": "Instance failed",
  "backup.overdue": "Backup overdue",
  "server.failed": "Bootstrap failed",
  "alert.unreachable": "Unreachable",
  "alert.disk": "Disk over 90 %",
  "alert.memory": "Memory over 90 %",
};

const counted = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
/** "View all", only when the list shows part of what there is. */
const more = (total: number, href: string, name: string) => (total > SHOWN ? { href, name } : undefined);

/**
 * The team's Overview, a dashboard (T-071): the page header with the counts, five
 * stat tiles, the servers' and the updates' charts, what needs attention beside
 * recent activity, and the production instances as cards. All of it comes from
 * GET /teams/{teamId}/overview, asked in the browser: every part shows its own
 * loading state until then. It asks again on the team's live events, at most
 * once every 5 seconds, and every minute for new readings. A team with no
 * servers and no instances gets one card that says where to start instead.
 */
export function TeamOverview({
  teamId,
  teamName,
  canAddServers,
  canAddInstances,
}: {
  teamId: string;
  teamName: string;
  canAddServers: boolean;
  canAddInstances: boolean;
}) {
  const { overview, now, failed } = useOverview(teamId);
  const base = `/teams/${teamId}`;
  const tiles = overview?.tiles;
  const empty = tiles && tiles.servers.total === 0 && tiles.instances.total === 0;

  return (
    <ListPage
      header={{
        breadcrumb: [{ label: "Teams", href: "/teams" }, { label: teamName }],
        title: teamName,
        meta: tiles ? (
          [counted(tiles.instances.total, "instance", "instances"), counted(tiles.servers.total, "server", "servers")].join(
            " · ",
          )
        ) : failed ? undefined : (
          <Skeleton className="h-4 w-36" />
        ),
      }}
    >
      {failed && !overview ? (
        <p role="alert" className="rounded-xl border bg-card px-4 py-10 text-center text-destructive">
          The Overview could not be loaded. Reload the page to try again.
        </p>
      ) : empty ? (
        <GetStarted base={base} canAddServers={canAddServers} canAddInstances={canAddInstances} />
      ) : (
        <>
          <OverviewTiles base={base} tiles={tiles} />
          <div className="grid gap-5 lg:grid-cols-2">
            <ServersPanel series={overview?.serverSeries} />
            <UpdatesPanel days={overview?.updatesPerDay} />
          </div>
          <div className="grid gap-5 lg:grid-cols-3">
            <NeedsAttention
              base={base}
              items={overview?.attention}
              total={overview?.attentionTotal ?? 0}
              now={now}
              className="lg:col-span-2"
            />
            <RecentActivity base={base} rows={overview?.activity} />
          </div>
          <ProductionInstances
            teamId={teamId}
            instances={overview?.production}
            total={overview?.productionTotal}
            now={now}
            canAddInstances={canAddInstances}
          />
        </>
      )}
    </ListPage>
  );
}

/** The team's overview, asked at once, then again on live events (at most every 5 s) and every minute. */
function useOverview(teamId: string) {
  const [state, setState] = useState<{ teamId: string; overview?: Overview; now: number; failed?: boolean }>();
  const requests = useRef(0);
  const lastLoad = useRef(0);
  const waiting = useRef<ReturnType<typeof setTimeout>>(undefined);

  const load = useCallback(async () => {
    lastLoad.current = Date.now();
    const request = ++requests.current;
    const { data } = await api
      .GET("/teams/{teamId}/overview", { params: { path: { teamId } } })
      .catch(() => ({ data: undefined }));
    if (request !== requests.current) return; // a newer request is on its way
    setState((previous) => {
      const same = previous?.teamId === teamId ? previous : undefined;
      return data
        ? { teamId, overview: data, now: Date.now() }
        : { teamId, overview: same?.overview, now: same?.now ?? Date.now(), failed: true };
    });
  }, [teamId]);

  // A burst of events is one request, REFRESH_EVERY after the last one at the latest.
  const refresh = useCallback(() => {
    if (waiting.current) return;
    waiting.current = setTimeout(
      () => {
        waiting.current = undefined;
        void load();
      },
      Math.max(0, lastLoad.current + REFRESH_EVERY - Date.now()),
    );
  }, [load]);

  useEffect(() => {
    const first = setTimeout(load); // after the effect, not inside it
    const readings = setInterval(refresh, READINGS_EVERY);
    return () => {
      clearTimeout(first);
      clearInterval(readings);
      clearTimeout(waiting.current);
      waiting.current = undefined;
    };
  }, [load, refresh]);

  useLiveEvents((event) => {
    // Members change nothing the dashboard shows.
    if (event.type === "changed" && event.kind === "member") return;
    refresh();
  });

  const current = state?.teamId === teamId ? state : undefined;
  return { overview: current?.overview, now: current?.now ?? 0, failed: current?.failed ?? false };
}

/**
 * The five stat tiles, in one row from `lg` (two rows below): the big number,
 * and a small line whose bad part is red or amber. `tiles` is undefined while
 * they load.
 */
export function OverviewTiles({ base, tiles }: { base: string; tiles?: Tiles }) {
  const bad = (count: number, text: string, tone: TileNote["bad"]): TileNote[] =>
    count > 0 ? [{ text: `${count} ${text}`, bad: tone }] : [];
  const loading = !tiles;
  return (
    <section aria-label="At a glance" className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
      <StatTile
        label="Instances"
        loading={loading}
        value={tiles?.instances.running}
        notes={
          tiles && [{ text: `of ${tiles.instances.total} running` }, ...bad(tiles.instances.failed, "failed", "critical")]
        }
        href={`${base}/instances`}
      />
      <StatTile
        label="Servers"
        loading={loading}
        value={tiles?.servers.ready}
        notes={
          tiles && [{ text: `of ${tiles.servers.total} ready` }, ...bad(tiles.servers.unreachable, "unreachable", "critical")]
        }
        href={`${base}/servers`}
      />
      <StatTile
        label="Backups"
        loading={loading}
        value={tiles?.backups.backedUp}
        notes={
          tiles && [{ text: `of ${tiles.backups.total} production` }, ...bad(tiles.backups.overdue, "overdue", "warning")]
        }
      />
      <StatTile
        label="Alerts"
        loading={loading}
        value={tiles?.alerts.open}
        notes={tiles && [{ text: `${tiles.alerts.raised} raised in 24 hours` }]}
        href={`${base}/activity?kind=alert`}
      />
      <StatTile
        label="Updates"
        loading={loading}
        value={tiles?.updates.total}
        notes={
          tiles && [
            { text: "in 7 days" },
            ...(tiles.updates.failed > 0 ? bad(tiles.updates.failed, "failed", "critical") : [{ text: "none failed" }]),
          ]
        }
      />
    </section>
  );
}

/** Rows standing in for a list while it loads. */
function RowsSkeleton({ rows = 3 }: { rows?: number }) {
  return (
    <div className="flex flex-col gap-3">
      {Array.from({ length: rows }, (_, n) => (
        <Skeleton key={n} className="h-9" />
      ))}
    </div>
  );
}

const viewAll = "text-[13px] font-semibold text-primary underline-offset-4 hover:underline";

/**
 * What needs a person: each item's kind as a pill, its details linking where to
 * act, and since when. `items` is undefined while it loads.
 */
export function NeedsAttention({
  base,
  items,
  total,
  now,
  className,
}: {
  base: string;
  items?: Attention[];
  total: number;
  /** When the items were read, for "3 min ago". */
  now: number;
  className?: string;
}) {
  const all = more(total, `${base}/activity`, "View all in the team's activity");
  return (
    <Panel
      title="Needs attention"
      count={items ? total : undefined}
      busy={!items}
      className={className}
      action={
        all && (
          <Link href={all.href} aria-label={all.name} className={viewAll}>
            View all <span aria-hidden>→</span>
          </Link>
        )
      }
    >
      {!items ? (
        <RowsSkeleton />
      ) : items.length === 0 ? (
        <p className="flex min-h-24 flex-1 items-center justify-center gap-1.5 font-medium text-status-good-text">
          <CircleCheck aria-hidden className="size-4" />
          Nothing needs attention
        </p>
      ) : (
        <ul aria-label="What needs attention" className="flex flex-col">
          {items.map((item) => (
            <li
              key={`${item.kind} ${item.link}`}
              className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t py-2.5 first:border-t-0 first:pt-0"
            >
              <span className="w-36 shrink-0">
                <StatusPill status={problems[item.kind]} />
              </span>
              <Link href={item.link} className="min-w-0 flex-1 font-medium break-words hover:underline">
                {item.details}
              </Link>
              <time
                dateTime={item.since}
                title={new Date(item.since).toLocaleString("en")}
                className="shrink-0 text-[13px] text-muted-foreground"
              >
                {timeAgo(item.since, now)}
              </time>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

/** The team's last 10 activity events, and a link to all of them. `rows` is undefined while they load. */
export function RecentActivity({ base, rows }: { base: string; rows?: Activity[] }) {
  return (
    <Panel
      title="Recent activity"
      busy={!rows}
      action={
        <Link href={`${base}/activity`} aria-label="View all activity" className={viewAll}>
          View all <span aria-hidden>→</span>
        </Link>
      }
    >
      {!rows ? (
        <RowsSkeleton />
      ) : rows.length === 0 ? (
        <p className="flex min-h-24 flex-1 items-center justify-center text-[13px] text-muted-foreground">No activity yet.</p>
      ) : (
        <ActivityItems rows={rows} />
      )}
    </Panel>
  );
}

/** The production instances as cards (T-069's), two to a row from `lg`. `instances` is undefined while they load. */
export function ProductionInstances({
  teamId,
  instances,
  total,
  now,
  canAddInstances,
}: {
  teamId: string;
  instances?: Instance[];
  total?: number;
  now: number;
  canAddInstances: boolean;
}) {
  const base = `/teams/${teamId}`;
  return (
    <section aria-label="Production instances" className="flex flex-col gap-3">
      <ListHeading
        title="Production instances"
        count={total}
        more={total === undefined ? undefined : more(total, `${base}/instances`, "View every instance")}
      />
      <CardGrid
        kind="secondary"
        label="Production instances"
        rows={instances ?? []}
        state={instances ? undefined : "loading"}
        rowKey={(instance) => instance.id}
        card={(instance) => <InstanceCard teamId={teamId} instance={instance} now={now} />}
        empty={
          <>
            No production instances yet.{" "}
            {canAddInstances ? (
              <>
                <Link
                  href={`${base}/instances/new`}
                  className="font-semibold text-primary underline-offset-4 hover:underline"
                >
                  New instance
                </Link>
                , or switch one to production in its Settings.
              </>
            ) : (
              "An owner switches an instance to production in its Settings."
            )}
          </>
        }
      />
    </section>
  );
}

/** A team with nothing in it yet: a server first, then an instance on it. */
function GetStarted({
  base,
  canAddServers,
  canAddInstances,
}: {
  base: string;
  canAddServers: boolean;
  canAddInstances: boolean;
}) {
  const step = (allowed: boolean, href: string, label: string) =>
    allowed ? (
      <Link href={href} className="font-semibold text-primary underline-offset-4 hover:underline">
        {label}
      </Link>
    ) : (
      <span className="font-semibold">{label}</span>
    );
  return (
    <Card role="region" aria-label="Get started">
      <CardHeader>
        <CardTitle>
          <h2>Get started</h2>
        </CardTitle>
        <CardDescription>This team has no servers and no instances yet.</CardDescription>
      </CardHeader>
      <CardContent>
        <ol className="flex list-decimal flex-col gap-2 pl-5">
          <li>
            {step(canAddServers, `${base}/servers/new`, "Add server")}: an Ubuntu server, which Zillsh sets up to
            run Odoo.
          </li>
          <li>
            {step(canAddInstances, `${base}/instances/new`, "New instance")}: an Odoo instance on that server. Attach
            your repositories to it, and pushes update it.
          </li>
        </ol>
        {!(canAddServers && canAddInstances) && (
          <p className="mt-3 text-[13px] text-muted-foreground">An owner or an admin of the team adds them.</p>
        )}
      </CardContent>
    </Card>
  );
}
