import { ArrowUpRight, GitBranch } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { EditionPill, ProductionPill } from "@/components/kit/instance-pills";
import { StatusPill, statusWords } from "@/components/kit/status-pill";
import { UsageBar } from "@/components/kit/usage-bar";
import { buttonVariants } from "@/components/ui/button";
import type { components } from "@/lib/api/schema";
import { formatBytes, timeAgo } from "@/lib/format";
import { cn } from "@/lib/utils";

type Instance = components["schemas"]["InstanceDto"];

/** RAM as a share of the instance's memory limit, with "191 MB of 2 GB" for hover; null without a reading. */
export function ramOf(instance: Pick<Instance, "memoryUsed" | "memoryLimit">) {
  const { memoryUsed: used, memoryLimit: limit } = instance;
  if (used === null || limit <= 0) return { percent: null, detail: undefined };
  return { percent: (used / limit) * 100, detail: `${formatBytes(used)} of ${formatBytes(limit)}` };
}

/** "3 h ago · s3.eu-central-1.amazonaws.com", or "Never", in amber on production, which is backed up daily. */
export function lastBackupText(instance: Pick<Instance, "lastBackup" | "production">, now: number): ReactNode {
  const backup = instance.lastBackup;
  if (!backup) {
    return (
      <span className={instance.production ? "font-medium text-status-warning-text" : "text-muted-foreground"}>
        Never
      </span>
    );
  }
  return [timeAgo(backup.at, now), backup.storage].filter(Boolean).join(" · ");
}

/** "main · updated 2 d ago", "main · not updated yet", or "No repository". */
export function firstRepositoryText(instance: Pick<Instance, "firstRepository">, now: number): string {
  const first = instance.firstRepository;
  if (!first) return "No repository";
  return `${first.branch} · ${first.deployedAt ? `updated ${timeAgo(first.deployedAt, now)}` : "not updated yet"}`;
}

/**
 * An instance as a card, on the Instances list and the Overview (T-071): its
 * name, Production and edition, and status; where it runs; its last backup, CPU
 * and RAM; its first repository's branch and last update; Mail (not on
 * production) and Open Odoo. Works in server and client components alike: it
 * holds no state, and `now` is the request's time, for "2 d ago".
 */
export function InstanceCard({ teamId, instance, now }: { teamId: string; instance: Instance; now: number }) {
  const href = `/teams/${teamId}/instances/${instance.id}`;
  const ram = ramOf(instance);
  const action = cn(buttonVariants({ variant: "outline", size: "sm" }), "h-8 px-3 font-semibold");

  return (
    <article aria-label={instance.name} data-instance-card className="flex flex-col rounded-xl border bg-card">
      <div className="flex flex-col gap-4 p-5">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[15px] leading-6 font-semibold [overflow-wrap:anywhere]">
                <Link href={href} className="hover:underline">
                  {instance.name}
                </Link>
              </h3>
              {instance.production && <ProductionPill />}
              <EditionPill edition={instance.edition} />
            </div>
            <p className="truncate text-[13px] text-muted-foreground">
              {instance.serverName} · Odoo {instance.odooVersion} · {instance.hostname}
            </p>
          </div>
          <StatusPill status={statusWords.instance[instance.status]} />
        </div>
        <dl className="grid grid-cols-[88px_minmax(0,1fr)] items-center gap-x-4 gap-y-2.5 text-[13px]">
          <dt className="text-muted-foreground">Last backup</dt>
          <dd className="truncate">{lastBackupText(instance, now)}</dd>
          <dt className="text-muted-foreground">CPU</dt>
          <dd>
            <UsageBar label="CPU" percent={instance.cpuPercent} />
          </dd>
          <dt className="text-muted-foreground">RAM</dt>
          <dd>
            <UsageBar label="RAM" percent={ram.percent} detail={ram.detail} />
          </dd>
        </dl>
      </div>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-3 border-t px-5 py-3">
        <span className="flex min-w-0 items-center gap-1.5 text-[13px] text-muted-foreground">
          <GitBranch aria-hidden className="size-4 shrink-0" />
          <span className="truncate">{firstRepositoryText(instance, now)}</span>
        </span>
        <span className="flex gap-2">
          {!instance.production && (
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
