import { cookies } from "next/headers";
import Link from "next/link";
import type { ReactNode } from "react";
import { BackUpNow } from "@/components/backup-controls";
import { StatusPill, statusWords } from "@/components/kit/status-pill";
import { InstanceCpu } from "@/components/metrics";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { serverApi } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";
import { duration, formatBytes, timeAgo } from "@/lib/format";
import { getInstance } from "@/lib/instance";
import { requestTime } from "@/lib/request-time";
import { canBackUp, type Role } from "@/lib/roles";

type Build = components["schemas"]["BuildDto"];
type Instance = components["schemas"]["InstanceDetailDto"];
type Backup = components["schemas"]["BackupDto"];

/**
 * An instance's Overview: its current build, resources and backups on the left,
 * its activity on the right. Rendered on the server, so its times are the
 * server's; the live layer renders it anew when something changes.
 */
export async function InstanceOverview({
  teamId,
  projectId,
  instanceId,
  role,
}: {
  teamId: string;
  projectId: string;
  instanceId: string;
  role: Role;
}) {
  const instance = await getInstance(teamId, projectId, instanceId);
  const { data: backups = [] } = await serverApi((await cookies()).toString()).GET("/teams/{teamId}/backups", {
    params: { path: { teamId }, query: { instanceId } },
  });
  const now = await requestTime();
  const base = `/teams/${teamId}/projects/${projectId}/instances/${instanceId}`;

  return (
    <div className="flex flex-wrap items-start gap-5">
      <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-5">
        <CurrentBuild teamId={teamId} projectId={projectId} build={instance.currentBuild} base={base} now={now} />
        <Resources teamId={teamId} instance={instance} base={base} />
        <Backups teamId={teamId} instance={instance} backups={backups} base={base} role={role} now={now} />
      </div>
      <aside aria-label="Activity" className="min-w-0 flex-[1_1_320px]">
        {/* T-044: <ActivityFeed teamId={teamId} instanceId={instanceId} limit={10} /> goes here. */}
        <Card>
          <Header title="Activity" />
          <CardContent className="text-[13px] text-muted-foreground">
            What happens to this instance shows here.
          </CardContent>
        </Card>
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
        <div key={label}>
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="font-semibold [overflow-wrap:anywhere]">{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const databaseWords: Record<NonNullable<Build["database"]>, string> = {
  fresh: "Created fresh",
  kept: "Kept, modules updated",
  copied: "Copied from production",
};

function CurrentBuild({
  teamId,
  projectId,
  build,
  base,
  now,
}: {
  teamId: string;
  projectId: string;
  build: Build | null;
  base: string;
  now: number;
}) {
  if (!build) {
    return (
      <Card role="region" aria-label="Current build">
        <Header title="Current build" />
        <CardContent className="text-[13px] text-muted-foreground">
          No builds yet. Deploy builds the branch&apos;s head; so does every push to it.
        </CardContent>
      </Card>
    );
  }
  const active = build.status === "queued" || build.status === "running";
  const how = build.trigger === "push" ? "by push" : "by hand";
  const when = {
    queued: ["Queued", build.createdAt],
    running: ["Started", build.startedAt ?? build.createdAt],
    success: ["Deployed", build.finishedAt ?? build.createdAt],
    failed: ["Failed", build.finishedAt ?? build.createdAt],
  }[build.status];

  return (
    <Card role="region" aria-label="Current build">
      <Header title="Current build" link={{ label: "All builds", href: `${base}/builds` }} />
      <CardContent className="flex flex-col gap-3.5">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <StatusPill status={statusWords.build[build.status]} />
          <span className="font-mono text-[13px] text-muted-foreground">
            {build.commit?.slice(0, 7) ?? "head"}
          </span>
          {build.commitMessage && <span className="font-medium">{build.commitMessage}</span>}
          <Link
            href={`/teams/${teamId}/projects/${projectId}/builds/${build.id}`}
            className="ml-auto text-[13px] font-semibold text-primary hover:underline"
          >
            View log
          </Link>
        </div>
        {active && (
          <div className="flex flex-col gap-1.5">
            <div
              role="progressbar"
              aria-label="Build in progress"
              className="h-1.5 overflow-hidden rounded-full bg-muted"
            >
              <div className="h-full w-1/4 animate-indeterminate rounded-full bg-primary" />
            </div>
            <p className="text-[13px] text-muted-foreground">
              {build.currentStep ?? (build.status === "queued" ? "Waiting for the server" : "Starting")}
            </p>
          </div>
        )}
        <Facts
          facts={[
            [when[0], `${timeAgo(when[1], now)}, ${how}`],
            [
              "Duration",
              build.startedAt && build.finishedAt
                ? duration(build.startedAt, build.finishedAt)
                : active
                  ? "In progress"
                  : "–",
            ],
            ["Database", build.database ? databaseWords[build.database] : active ? "Set up during the build" : "–"],
          ]}
        />
      </CardContent>
    </Card>
  );
}

function Resources({ teamId, instance, base }: { teamId: string; instance: Instance; base: string }) {
  const used = instance.memoryUsed;
  const share = used == null ? 0 : Math.min(100, (used / instance.memoryLimit) * 100);
  const memoryText =
    used == null
      ? "No reading in the last 5 minutes"
      : `${formatBytes(used)} of ${formatBytes(instance.memoryLimit)}`;

  return (
    <Card role="region" aria-label="Resources">
      <Header title="Resources" link={{ label: "All metrics", href: `${base}/metrics` }} />
      <CardContent className="flex flex-col gap-4">
        <Facts
          facts={[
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
        <div className="flex flex-col gap-1.5">
          <div className="flex justify-between gap-2 text-[13px]">
            <span className="font-medium">Memory</span>
            <span className="text-muted-foreground">{memoryText}</span>
          </div>
          <div
            role="meter"
            aria-label="Memory"
            aria-valuemin={0}
            aria-valuemax={instance.memoryLimit}
            aria-valuenow={used ?? 0}
            aria-valuetext={memoryText}
            className="h-2 overflow-hidden rounded-full bg-muted"
          >
            <div className="h-full rounded-full bg-primary" style={{ width: `${share}%` }} />
          </div>
        </div>
        <InstanceCpu teamId={teamId} instanceId={instance.id} />
      </CardContent>
    </Card>
  );
}

function Backups({
  teamId,
  instance,
  backups,
  base,
  role,
  now,
}: {
  teamId: string;
  instance: Instance;
  backups: Backup[];
  base: string;
  role: Role;
  now: number;
}) {
  // Newest first, as the API returns them.
  const latest = backups[0];
  const lastGood = backups.find((backup) => backup.status === "success");
  const size = lastGood && (lastGood.databaseBytes ?? 0) + (lastGood.filestoreBytes ?? 0);
  const state =
    latest?.status === "queued"
      ? "A backup is queued."
      : latest?.status === "running"
        ? "A backup is running."
        : lastGood
          ? `Last backup ${timeAgo(lastGood.createdAt, now)}${size ? `, ${formatBytes(size)}` : ""}.`
          : "No backups yet.";
  const schedule =
    instance.stage === "production" ? "Production is backed up daily." : "Backed up when someone asks.";

  return (
    <Card role="region" aria-label="Backups">
      <Header title="Backups" link={{ label: "All backups", href: `${base}/backups` }} />
      <CardContent className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-[13px] text-muted-foreground">
          {state} {schedule}
        </p>
        {canBackUp(role) && <BackUpNow teamId={teamId} projectId={instance.projectId} branch={instance.branch} />}
      </CardContent>
    </Card>
  );
}
