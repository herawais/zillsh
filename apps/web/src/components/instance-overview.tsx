import { cookies } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import { hasCpuShare, lastBackupText, ramOf } from "@/components/instance-card";
import { EditionPill } from "@/components/kit/instance-pills";
import { PageContent } from "@/components/kit/page-content";
import { Panel, panelRow, panelRows } from "@/components/kit/panel";
import { StatusPill, statusWords } from "@/components/kit/status-pill";
import { UsageBar } from "@/components/kit/usage-bar";
import { ActivityFeed } from "@/components/live/activity-feed";
import { serverApi } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";
import { inCluster, NO_METRICS } from "@/lib/cluster";
import { duration, timeAgo } from "@/lib/format";
import { getInstance } from "@/lib/instance";
import { requestTime } from "@/lib/request-time";
import { triggerWords, upgradeWords } from "@/lib/update";
import { cn } from "@/lib/utils";

type Instance = components["schemas"]["InstanceDetailDto"];
type Update = components["schemas"]["UpdateDto"];
type Repository = components["schemas"]["RepositoryDto"];

/**
 * An instance's Overview: what it is, its last update, last backup, CPU and RAM (when it supports them)
 * and its repositories on the left; its recent activity on the right. Rendered
 * on the server, so its times are the server's; the live layer renders it anew
 * when something changes.
 */
export async function InstanceOverview({ teamId, instanceId }: { teamId: string; instanceId: string }) {
  const instance = await getInstance(teamId, instanceId);
  const { data: repositories = [] } = await serverApi((await cookies()).toString()).GET(
    "/teams/{teamId}/instances/{instanceId}/repositories",
    { params: { path: { teamId, instanceId } } },
  );
  const now = await requestTime();
  const base = `/teams/${teamId}/instances/${instanceId}`;

  return (
    <PageContent>
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-4">
          <Summary teamId={teamId} instance={instance} />
          <LastUpdate update={instance.latestUpdate} base={base} now={now} />
          {(instance.supports.backups || instance.supports.metrics) && (
            <BackupAndResources instance={instance} base={base} now={now} />
          )}
          <Repositories repositories={repositories} base={base} now={now} />
        </div>
        <aside aria-label="Activity" className="min-w-0 flex-[1_1_384px]">
          <ActivityFeed teamId={teamId} instanceId={instanceId} />
        </aside>
      </div>
    </PageContent>
  );
}

/** A panel's link to the rest, at its title's right end. */
function More({ label, href }: { label: string; href: string }) {
  return (
    <Link href={href} className="text-xs font-medium text-primary underline-offset-4 hover:underline">
      {label}
    </Link>
  );
}

/** Label-and-value pairs in a row that wraps. */
function Facts({ facts }: { facts: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[repeat(auto-fit,minmax(140px,1fr))] gap-3">
      {facts.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="font-medium [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Summary({ teamId, instance }: { teamId: string; instance: Instance }) {
  return (
    <Panel title="Instance">
      <Facts
        facts={[
          ["Status", <StatusPill key="status" status={statusWords.instance[instance.status]} />],
          [
            "URL",
            <a key="url" href={instance.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">
              {instance.hostname}
            </a>,
          ],
          ["Edition", <EditionPill key="edition" edition={instance.edition} />],
          [
            "Server",
            <Link key="server" href={`/teams/${teamId}/servers/${instance.serverId}`} className="hover:underline">
              {instance.serverName}
            </Link>,
          ],
          ["Odoo", `${instance.odooVersion}, Python ${instance.pythonVersion}`],
          ["Database", <span key="database" className="font-mono text-mono">{instance.database}</span>],
          ...(inCluster(instance) ? [["Volume", `${instance.volumeGb} GB`] as [string, ReactNode]] : []),
        ]}
      />
    </Panel>
  );
}

function LastUpdate({ update, base, now }: { update: Update | null; base: string; now: number }) {
  if (!update) {
    return (
      <Panel title="Last update">
      <p className="text-xs text-muted-foreground">No updates yet.</p>
      </Panel>
    );
  }
  const active = update.status === "queued" || update.status === "running";
  const when = {
    queued: ["Queued", update.createdAt],
    running: ["Started", update.startedAt ?? update.createdAt],
    success: ["Finished", update.finishedAt ?? update.createdAt],
    failed: ["Failed", update.finishedAt ?? update.createdAt],
  }[update.status];

  return (
    <Panel title="Last update" action={<More label="History" href={`${base}/history`} />}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <StatusPill status={statusWords.update[update.status]} />
        <span className="font-medium">{triggerWords[update.trigger]}</span>
        <Link
          href={`${base}/updates/${update.id}`}
          className="ml-auto text-xs font-medium text-primary hover:underline"
        >
          View update
        </Link>
      </div>
      {active && (
        <div className="flex flex-col gap-1.5">
          <div role="progressbar" aria-label="Update in progress" className="h-1.5 overflow-hidden rounded-full bg-border">
            <div className="h-full w-1/4 animate-indeterminate rounded-full bg-primary" />
          </div>
          <p className="text-xs text-muted-foreground">
            {update.currentStep ?? (update.status === "queued" ? "Waiting for its turn" : "Starting")}
          </p>
        </div>
      )}
      <Facts
        facts={[
          [when[0], timeAgo(when[1], now)],
          [
            "Took",
            update.startedAt && update.finishedAt
              ? duration(update.startedAt, update.finishedAt)
              : active
                ? "In progress"
                : "–",
          ],
          ["Upgrade", upgradeWords(update.upgrade)],
        ]}
      />
      {update.repositories.length > 0 && (
        <ul aria-label="Commits" className={panelRows}>
          {update.repositories.map((repository) => (
            <li key={repository.id} className={cn(panelRow, "min-w-0")}>
              <span className="shrink-0 font-medium">{repository.name}</span>
              <span className="shrink-0 text-muted-foreground">{repository.branch}</span>
              <span className="shrink-0 font-mono text-mono text-muted-foreground">{repository.commit.slice(0, 7)}</span>
              {repository.commitMessage && <span className="truncate">{repository.commitMessage}</span>}
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function BackupAndResources({ instance, base, now }: { instance: Instance; base: string; now: number }) {
  const ram = ramOf(instance);
  const { backups, metrics } = instance.supports;
  return (
    <Panel
      title={backups && metrics ? "Backup and resources" : backups ? "Backup" : "Resources"}
      action={metrics && <More label="All metrics" href={`${base}/metrics`} />}
    >
      <dl className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-x-4 gap-y-2.5">
        {backups && (
          <>
            <dt className="text-muted-foreground">Last backup</dt>
            <dd className="flex min-w-0 flex-wrap items-baseline gap-x-3">
              <span className="truncate">{lastBackupText(instance, now)}</span>
              <Link href={`${base}/backups`} className="text-xs font-medium text-primary hover:underline">
                All backups
              </Link>
            </dd>
          </>
        )}
        {metrics && !instance.metricsAvailable && (
          <>
            <dt className="text-muted-foreground">CPU, RAM</dt>
            <dd>Unavailable: {NO_METRICS}.</dd>
          </>
        )}
        {metrics && instance.metricsAvailable && (
          <>
            {hasCpuShare(instance) && (
              <>
                <dt className="text-muted-foreground">CPU</dt>
                <dd>
                  <UsageBar label="CPU" percent={instance.cpuPercent} />
                </dd>
              </>
            )}
            <dt className="text-muted-foreground">RAM</dt>
            <dd>
              <UsageBar label="RAM" percent={ram.percent} detail={ram.detail} />
            </dd>
          </>
        )}
      </dl>
    </Panel>
  );
}

function Repositories({ repositories, base, now }: { repositories: Repository[]; base: string; now: number }) {
  return (
    <Panel title="Repositories" action={<More label="Manage repositories" href={`${base}/repositories`} />}>
      {repositories.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No repository yet. Attach one on the Repositories tab, then deploy it.
        </p>
      ) : (
        <ol className={panelRows}>
          {repositories.map((repository) => (
            <li key={repository.id} className={cn(panelRow, "flex-wrap gap-y-1")}>
              <span className="font-medium">{repository.name}</span>
              <span className="text-muted-foreground">{repository.branch}</span>
              {repository.deployedCommit ? (
                <>
                  <span className="font-mono text-mono text-muted-foreground">{repository.deployedCommit.slice(0, 7)}</span>
                  {repository.deployedMessage && (
                    <span className="min-w-0 flex-1 truncate">{repository.deployedMessage}</span>
                  )}
                  {repository.deployedAt && (
                    <span className="ml-auto text-xs text-muted-foreground">{timeAgo(repository.deployedAt, now)}</span>
                  )}
                </>
              ) : (
                <span className="text-muted-foreground">Not deployed yet</span>
              )}
            </li>
          ))}
        </ol>
      )}
    </Panel>
  );
}
