import { statusWords } from "@/components/kit/status-pill";
import type { components } from "@/lib/api/schema";
import { duration, formatBytes, timeAgo } from "@/lib/format";
import type { Stage } from "@/lib/roles";

type Branch = components["schemas"]["BranchDto"];

/** A branch as its pipeline card shows it, every time already in words. */
export type PipelineBranch = {
  name: string;
  stage: Stage;
  /** The status pill's word; the Status filter matches it too. */
  status: string;
  /** Its instance's page, or its latest build's while it has no instance. */
  href: string | null;
  commit: { sha: string; message: string | null } | null;
  /** While its build runs: the playbook task it is at, once the log names one. */
  building: { step: string | null } | null;
  queued: boolean;
  /** "Deployed 3 h ago · 4m 12s", "Failed 1 d ago · 2m 03s", "Being removed". */
  outcome: string | null;
  /** A staging branch whose last build copied production: "Copied from production 20 min ago". */
  copied: string | null;
  /** Production only: "612 MB of 2 GB", and when its last backup was made. */
  memory: string | null;
  lastBackup: string | null;
  /** Its Odoo, while it runs. */
  odooUrl: string | null;
  /** Its latest build's log, when there is no Odoo to open. */
  logHref: string | null;
};

/** The pill's word: a queued or running build first, then the instance, then the last build. */
function statusOf({ instance, latestBuild: build }: Branch): string {
  if (build?.status === "queued") return statusWords.build.queued;
  if (build?.status === "running") return statusWords.build.running;
  if (instance) return statusWords.instance[instance.status];
  if (build) return statusWords.build[build.status];
  return "No instance";
}

/** What the card shows of `branch`, with times counted from `now`. `base` is the project's path. */
export function pipelineBranch(branch: Branch, base: string, now: number): PipelineBranch {
  const { instance, latestBuild: build } = branch;
  const status = statusOf(branch);
  const took = build?.startedAt && build.finishedAt ? duration(build.startedAt, build.finishedAt) : null;
  const buildHref = build ? `${base}/builds/${build.id}` : null;
  // Running with nothing queued or building: its Odoo is the thing to open.
  const serving = instance?.status === "running" && status === statusWords.instance.running;

  let outcome: string | null = null;
  if (instance?.status === "removing") outcome = "Being removed";
  else if (status === statusWords.instance.running && build?.status === "success" && build.finishedAt)
    outcome = [`Deployed ${timeAgo(build.finishedAt, now)}`, took].filter(Boolean).join(" · ");
  else if (status === statusWords.instance.failed && build?.status === "failed")
    outcome = [`Failed ${timeAgo(build.finishedAt ?? build.createdAt, now)}`, took].filter(Boolean).join(" · ");

  const production = branch.stage === "production" && instance;
  return {
    name: branch.name,
    stage: branch.stage,
    status,
    href: instance ? `${base}/instances/${instance.id}` : buildHref,
    commit: build?.commit ? { sha: build.commit.slice(0, 7), message: build.commitMessage } : null,
    building: build?.status === "running" ? { step: build.currentStep } : null,
    queued: build?.status === "queued",
    outcome,
    copied:
      branch.stage === "staging" && build?.status === "success" && build.database === "copied" && build.finishedAt
        ? `Copied from production ${timeAgo(build.finishedAt, now)}`
        : null,
    memory: production
      ? instance.memoryUsed === null
        ? "No reading yet"
        : `${formatBytes(instance.memoryUsed)} of ${formatBytes(instance.memoryLimit)}`
      : null,
    lastBackup: production ? (instance.lastBackupAt ? timeAgo(instance.lastBackupAt, now) : "None yet") : null,
    odooUrl: serving ? instance.url : null,
    logHref: serving || instance?.status === "removing" ? null : buildHref,
  };
}

/** The pipeline's columns, left to right, each with what a build does to the database there. */
export const pipelineColumns: { stage: Stage; label: string; description: string }[] = [
  { stage: "development", label: "Development", description: "Fresh database with demo data on every build" },
  { stage: "staging", label: "Staging", description: "A neutralized copy of production on every build" },
  { stage: "production", label: "Production", description: "Data kept across builds, backed up daily" },
];
