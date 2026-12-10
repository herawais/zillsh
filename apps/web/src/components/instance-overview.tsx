import { cookies } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import { lastBackupText, ramOf } from "@/components/instance-card";
import { EditionPill } from "@/components/kit/instance-pills";
import { StatusPill, statusWords } from "@/components/kit/status-pill";
import { UsageBar } from "@/components/kit/usage-bar";
import { ActivityFeed } from "@/components/live/activity-feed";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { serverApi } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";
import { duration, timeAgo } from "@/lib/format";
import { getInstance } from "@/lib/instance";
import { requestTime } from "@/lib/request-time";
import { triggerWords, upgradeWords } from "@/lib/update";

type Instance = components["schemas"]["InstanceDetailDto"];
type Update = components["schemas"]["UpdateDto"];
type Repository = components["schemas"]["RepositoryDto"];

/**
 * An instance's Overview: what it is, its last update, last backup, CPU and RAM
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
    <div className="flex flex-wrap items-start gap-5">
      <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-5">
        <Summary teamId={teamId} instance={instance} />
        <LastUpdate update={instance.latestUpdate} base={base} now={now} />
        <BackupAndResources instance={instance} base={base} now={now} />
        <Repositories repositories={repositories} base={base} now={now} />
      </div>
      <aside aria-label="Activity" className="min-w-0 flex-[1_1_320px]">
        <ActivityFeed teamId={teamId} instanceId={instanceId} />
      </aside>
    </div>
  );
}

function Header({ title, link }: { title: string; link?: { label: string; href: string } }) {
  return (
    <CardHeader>
      <CardTitle>
        <h2>{title}</h2>
      </CardTitle>
      {link && (
        <CardAction>
          <Link href={link.href} className="text-[13px] font-semibold text-primary hover:underline">
            {link.label}
          </Link>
        </CardAction>
      )}
    </CardHeader>
  );
}

/** Label-and-value pairs in a row that wraps. */
function Facts({ facts }: { facts: [string, ReactNode][] }) {
  return (
    <dl className="grid grid-cols-[repeat(auto-fit,minmax(140px,1fr))] gap-3">
      {facts.map(([label, value]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="font-semibold [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Summary({ teamId, instance }: { teamId: string; instance: Instance }) {
  return (
    <Card role="region" aria-label="Instance">
      <Header title="Instance" />
      <CardContent>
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
            ["Database", <span key="database" className="font-mono">{instance.database}</span>],
          ]}
        />
      </CardContent>
    </Card>
  );
}

function LastUpdate({ update, base, now }: { update: Update | null; base: string; now: number }) {
  if (!update) {
    return (
      <Card role="region" aria-label="Last update">
        <Header title="Last update" />
        <CardContent className="text-[13px] text-muted-foreground">No updates yet.</CardContent>
      </Card>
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
    <Card role="region" aria-label="Last update">
      <Header title="Last update" link={{ label: "All updates", href: `${base}/updates` }} />
      <CardContent className="flex flex-col gap-3.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <StatusPill status={statusWords.update[update.status]} />
          <span className="font-medium">{triggerWords[update.trigger]}</span>
          <Link
            href={`${base}/updates/${update.id}`}
            className="ml-auto text-[13px] font-semibold text-primary hover:underline"
          >
            View update
          </Link>
        </div>
        {active && (
          <div className="flex flex-col gap-1.5">
            <div role="progressbar" aria-label="Update in progress" className="h-1.5 overflow-hidden rounded-full bg-muted">
              <div className="h-full w-1/4 animate-indeterminate rounded-full bg-primary" />
            </div>
            <p className="text-[13px] text-muted-foreground">
              {update.currentStep ?? (update.status === "queued" ? "Waiting for the server" : "Starting")}
            </p>
          </div>
        )}
        {update.repositories.length > 0 && (
          <ul aria-label="Commits" className="flex flex-col gap-1.5 text-[13px]">
            {update.repositories.map((repository) => (
              <li key={repository.id} className="flex min-w-0 gap-2">
                <span className="shrink-0 font-medium">{repository.name}</span>
                <span className="shrink-0 text-muted-foreground">{repository.branch}</span>
                <span className="shrink-0 font-mono text-muted-foreground">{repository.commit.slice(0, 7)}</span>
                {repository.commitMessage && <span className="truncate">{repository.commitMessage}</span>}
              </li>
            ))}
          </ul>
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
      </CardContent>
    </Card>
  );
}

function BackupAndResources({ instance, base, now }: { instance: Instance; base: string; now: number }) {
  const ram = ramOf(instance);
  return (
    <Card role="region" aria-label="Backup and resources">
      <Header title="Backup and resources" link={{ label: "All metrics", href: `${base}/metrics` }} />
      <CardContent>
        <dl className="grid grid-cols-[96px_minmax(0,1fr)] items-center gap-x-4 gap-y-3 text-[13px]">
          <dt className="text-muted-foreground">Last backup</dt>
          <dd className="flex min-w-0 flex-wrap items-baseline gap-x-3">
            <span className="truncate">{lastBackupText(instance, now)}</span>
            <Link href={`${base}/backups`} className="font-semibold text-primary hover:underline">
              All backups
            </Link>
          </dd>
          <dt className="text-muted-foreground">CPU</dt>
          <dd>
            <UsageBar label="CPU" percent={instance.cpuPercent} />
          </dd>
          <dt className="text-muted-foreground">RAM</dt>
          <dd>
            <UsageBar label="RAM" percent={ram.percent} detail={ram.detail} />
          </dd>
        </dl>
      </CardContent>
    </Card>
  );
}

function Repositories({ repositories, base, now }: { repositories: Repository[]; base: string; now: number }) {
  return (
    <Card role="region" aria-label="Repositories">
      <Header title="Repositories" link={{ label: "Manage repositories", href: `${base}/repositories` }} />
      <CardContent>
        {repositories.length === 0 ? (
          <p className="text-[13px] text-muted-foreground">
            No repository yet. Attach one on the Repositories tab, then deploy it.
          </p>
        ) : (
          <ol className="flex flex-col">
            {repositories.map((repository) => (
              <li
                key={repository.id}
                className="flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t py-2.5 text-[13px] first:border-t-0 first:pt-0 last:pb-0"
              >
                <span className="font-semibold">{repository.name}</span>
                <span className="text-muted-foreground">{repository.branch}</span>
                {repository.deployedCommit ? (
                  <>
                    <span className="font-mono text-muted-foreground">{repository.deployedCommit.slice(0, 7)}</span>
                    {repository.deployedMessage && (
                      <span className="min-w-0 flex-1 truncate">{repository.deployedMessage}</span>
                    )}
                    {repository.deployedAt && (
                      <span className="ml-auto text-muted-foreground">{timeAgo(repository.deployedAt, now)}</span>
                    )}
                  </>
                ) : (
                  <span className="text-muted-foreground">Not deployed yet</span>
                )}
              </li>
            ))}
          </ol>
        )}
      </CardContent>
    </Card>
  );
}
