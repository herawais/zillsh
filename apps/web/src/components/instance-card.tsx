import { ArrowUpRight, GitBranch, Globe, Layers, Server, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { EditionPill, ProductionPill } from "@/components/kit/instance-pills";
import { StatusPill, statusWords } from "@/components/kit/status-pill";
import { UsageBar } from "@/components/kit/usage-bar";
import { buttonVariants } from "@/components/ui/button";
import type { components } from "@/lib/api/schema";
import { NO_METRICS } from "@/lib/cluster";
import { formatBytes, timeAgo } from "@/lib/format";

type Instance = components["schemas"]["InstanceDto"];

/** RAM as a share of the instance's memory limit, with "191 MB of 2 GB" for hover; null without a reading. */
export function ramOf(instance: Pick<Instance, "memoryUsed" | "memoryLimit">) {
  const { memoryUsed: used, memoryLimit: limit } = instance;
  if (used === null || limit <= 0) return { percent: null, detail: undefined };
  return { percent: (used / limit) * 100, detail: `${formatBytes(used)} of ${formatBytes(limit)}` };
}

/**
 * Whether to show CPU as a share. An instance in the cluster never has one (its CPU is in
 * cores, on its Metrics tab), so once its RAM is read without a share of CPU, there is none.
 */
export const hasCpuShare = (instance: Pick<Instance, "cpuPercent" | "memoryUsed">) =>
  instance.cpuPercent !== null || instance.memoryUsed === null;

/** "3 h ago, Backups" (the name of the storage that holds it, in Ink 2), or "Never", in amber on production, which is backed up daily. */
export function lastBackupText(instance: Pick<Instance, "lastBackup" | "production">, now: number): ReactNode {
  const backup = instance.lastBackup;
  if (!backup) {
    return (
      <span className={instance.production ? "font-medium text-status-warning-text" : "text-muted-foreground"}>
        Never
      </span>
    );
  }
  if (!backup.storage) return timeAgo(backup.at, now);
  return (
    <>
      {timeAgo(backup.at, now)}, <span className="text-muted-foreground">{backup.storage}</span>
    </>
  );
}

/** "main, updated 2 d ago", "main, not updated yet", or "No repository". */
export function firstRepositoryText(instance: Pick<Instance, "firstRepository">, now: number): string {
  const first = instance.firstRepository;
  if (!first) return "No repository";
  return `${first.branch}, ${first.deployedAt ? `updated ${timeAgo(first.deployedAt, now)}` : "not updated yet"}`;
}

/** Where an instance runs, as properties: each an icon and a value, named on hover. */
export function instancePlaces(instance: Pick<Instance, "serverName" | "odooVersion" | "hostname">) {
  const places: { icon: LucideIcon; label: string; value: string }[] = [
    { icon: Server, label: "Server", value: instance.serverName },
    { icon: Layers, label: "Version", value: `Odoo ${instance.odooVersion}` },
    { icon: Globe, label: "Host name", value: instance.hostname },
  ];
  return places;
}

/**
 * An instance as a card, on the Instances list's card view and the Overview
 * (T-071): its name, Production and edition, and status; where it runs; its last
 * backup, CPU and RAM; its first repository's branch and last update; Mail (not
 * on production) and Open Odoo. Paper with a Line border, 8px corners, 12px
 * padding, no shadow. What it doesn't support where it runs (`supports`) is left out. Works in server and client components alike: it holds no
 * state, and `now` is the request's time, for "2 d ago".
 */
export function InstanceCard({ teamId, instance, now }: { teamId: string; instance: Instance; now: number }) {
  const href = `/teams/${teamId}/instances/${instance.id}`;
  const ram = ramOf(instance);
  const { backups, mail, metrics } = instance.supports;
  const action = buttonVariants({ variant: "outline" });

  return (
    <article aria-label={instance.name} data-instance-card className="flex flex-col rounded-lg border bg-card shadow-xs">
      <div className="flex flex-col gap-4 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-emphasis font-semibold [overflow-wrap:anywhere]">
                <Link href={href} className="hover:underline">
                  {instance.name}
                </Link>
              </h3>
              {instance.production && <ProductionPill />}
              <EditionPill edition={instance.edition} />
            </div>
            <ul aria-label="Where it runs" className="flex min-w-0 flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted-foreground">
              {instancePlaces(instance).map(({ icon: Icon, label, value }) => (
                <li key={label} title={label} className="flex min-w-0 items-center gap-1.5">
                  <Icon aria-hidden className="size-3.5 shrink-0" />
                  <span className="truncate">{value}</span>
                </li>
              ))}
            </ul>
          </div>
          <StatusPill status={statusWords.instance[instance.status]} />
        </div>
        {(backups || metrics) && (
          <dl className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-x-4 gap-y-2">
            {backups && (
              <>
                <dt className="text-muted-foreground">Last backup</dt>
                <dd className="truncate">{lastBackupText(instance, now)}</dd>
              </>
            )}
            {metrics && !instance.metricsAvailable && (
              <>
                <dt className="text-muted-foreground">CPU, RAM</dt>
                <dd className="truncate text-muted-foreground" title={`Unavailable: ${NO_METRICS}`}>
                  Unavailable: {NO_METRICS}
                </dd>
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
        )}
      </div>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t px-4 py-3">
        <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
          <GitBranch aria-hidden className="size-3.5 shrink-0" />
          <span className="truncate">{firstRepositoryText(instance, now)}</span>
        </span>
        <span className="flex gap-2">
          {mail && !instance.production && (
            <Link href={`${href}/mail`} className={action}>
              Mail
            </Link>
          )}
          <a href={instance.url} target="_blank" rel="noreferrer" className={action}>
            Open Odoo
            <ArrowUpRight aria-hidden />
          </a>
        </span>
      </div>
    </article>
  );
}
