import { CircleCheck } from "lucide-react";
import Link from "next/link";
import { DataList } from "@/components/kit/data-list";
import { ListHeading } from "@/components/kit/list-heading";
import { StatusPill, statusWords } from "@/components/kit/status-pill";
import { ActivityFeed } from "@/components/live/activity-feed";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import type { components } from "@/lib/api/schema";
import { formatBytes, timeAgo } from "@/lib/format";

type Overview = components["schemas"]["OverviewDto"];
type Attention = components["schemas"]["AttentionItemDto"];
type Production = components["schemas"]["InstanceDto"];
type Server = components["schemas"]["ServerOverviewDto"];

/** Each of the API's lists holds this many rows at most; its total counts them all (T-052). */
const SHOWN = 25;

const problems: Record<Attention["kind"], string> = {
  "update.failed": "Update failed",
  "instance.failed": "Instance failed",
  "backup.overdue": "Backup overdue",
  "server.failed": "Bootstrap failed",
  "alert.unreachable": "Unreachable",
  "alert.disk": "Disk over 90 %",
  "alert.memory": "Memory over 90 %",
};

/** "1.2 GB of 2 GB", as the instance page says it, or a dash without a reading. */
const share = (used: number | null, total: number | null) =>
  used === null || total === null ? "–" : `${formatBytes(used)} of ${formatBytes(total)}`;

/** "View all", only when the list shows part of what there is. */
const more = (total: number, href: string, name: string) => (total > SHOWN ? { href, name } : undefined);

/**
 * The team's Overview, from GET /teams/{teamId}/overview: what needs attention,
 * production, the servers and recent activity, each a list under its heading.
 * A server component, so its times are the request's; the live provider renders
 * it anew when activity arrives. A team with no servers and no instances gets
 * one card that says where to start instead. T-071 turns it into the dashboard.
 */
export function TeamOverview({
  teamId,
  overview,
  now,
  canAddServers,
  canAddInstances,
}: {
  teamId: string;
  overview: Overview;
  /** The request's time, for "2 min ago". */
  now: number;
  canAddServers: boolean;
  canAddInstances: boolean;
}) {
  const base = `/teams/${teamId}`;
  if (overview.serversTotal === 0 && overview.counts.instances === 0) {
    return <GetStarted base={base} canAddServers={canAddServers} canAddInstances={canAddInstances} />;
  }
  const ago = (iso: string) => timeAgo(iso, now);

  return (
    <>
      <section aria-label="Needs attention" className="flex flex-col gap-3">
        <ListHeading
          title="Needs attention"
          count={overview.attentionTotal}
          more={more(overview.attentionTotal, `${base}/activity`, "View all in the team's activity")}
        />
        <DataList<Attention>
          kind="secondary"
          columns={[
            { header: "Problem", cell: (item) => <StatusPill status={problems[item.kind]} /> },
            { header: "Details", cell: (item) => item.message },
            { header: "Since", cell: (item) => ago(item.since), align: "end" },
          ]}
          rows={overview.attention}
          rowKey={(item) => `${item.kind} ${item.link}`}
          rowHref={(item) => item.link}
          empty={
            <span className="inline-flex items-center gap-1.5 font-medium text-status-good-text">
              <CircleCheck aria-hidden className="size-4" />
              Nothing needs attention
            </span>
          }
        />
      </section>

      <section aria-label="Production" className="flex flex-col gap-3">
        <ListHeading
          title="Production"
          count={overview.productionTotal}
          more={more(overview.productionTotal, `${base}/instances`, "View every instance")}
        />
        <DataList<Production>
          kind="secondary"
          columns={[
            { header: "Name", cell: (instance) => instance.name },
            { header: "Server", cell: (instance) => instance.serverName },
            { header: "Status", cell: (instance) => <StatusPill status={statusWords.instance[instance.status]} /> },
            { header: "Memory", cell: (instance) => share(instance.memoryUsed, instance.memoryLimit), align: "end" },
            {
              header: "Last backup",
              cell: (instance) =>
                instance.lastBackup ? (
                  ago(instance.lastBackup.at)
                ) : (
                  <span className="font-medium text-status-warning-text">Never</span>
                ),
              align: "end",
            },
          ]}
          rows={overview.production}
          rowKey={(instance) => instance.id}
          rowHref={(instance) => `${base}/instances/${instance.id}`}
          empty="No production instances yet. An owner switches an instance to production in its Settings."
        />
      </section>

      <section aria-label="Servers" className="flex flex-col gap-3">
        <ListHeading
          title="Servers"
          count={overview.serversTotal}
          description={byStatus(overview.serversByStatus)}
          more={more(overview.serversTotal, `${base}/servers`, "View every server")}
        />
        <DataList<Server>
          kind="secondary"
          columns={[
            { header: "Name", cell: (server) => server.name },
            { header: "Status", cell: (server) => <StatusPill status={statusWords.server[server.status]} /> },
            {
              header: "CPU load",
              cell: (server) => (server.load1 === null ? "–" : server.load1.toFixed(2)),
              align: "end",
            },
            { header: "Memory", cell: (server) => share(server.memoryUsed, server.memoryTotal), align: "end" },
            { header: "Disk", cell: (server) => share(server.diskUsed, server.diskTotal), align: "end" },
          ]}
          rows={overview.servers}
          rowKey={(server) => server.id}
          rowHref={(server) => `${base}/servers/${server.id}`}
          empty="No servers yet."
        />
      </section>

      <ActivityFeed teamId={teamId} title="Recent activity" />
    </>
  );
}

/** "2 ready, 1 unreachable": the statuses the team's servers are in, in the API's order. */
function byStatus(counts: Overview["serversByStatus"]) {
  const parts = (Object.keys(statusWords.server) as (keyof typeof statusWords.server)[])
    .filter((status) => counts[status] > 0)
    .map((status) => `${counts[status]} ${statusWords.server[status].toLowerCase()}`);
  return parts.length ? parts.join(", ") : undefined;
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
