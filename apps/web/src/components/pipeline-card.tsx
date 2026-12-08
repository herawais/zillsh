import { ArrowUpRight, Copy } from "lucide-react";
import Link from "next/link";
import { useId, type ReactNode } from "react";
import { StatusPill } from "@/components/kit/status-pill";
import type { PipelineBranch } from "@/lib/pipeline";
import { cn } from "@/lib/utils";

/**
 * A branch on the project's pipeline: its name (opening its instance), status,
 * commit, then what is going on: a build's indeterminate bar and current step,
 * or when it was deployed and how long it took. Production adds its memory and
 * last backup. The card's own actions, `menu`, sit at its top right.
 */
export function PipelineCard({ branch, menu }: { branch: PipelineBranch; menu?: ReactNode }) {
  const stepId = useId();
  const link = branch.odooUrl ? (
    <a href={branch.odooUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 font-semibold text-primary hover:underline">
      Open Odoo
      <ArrowUpRight aria-hidden className="size-3.5" />
    </a>
  ) : branch.logHref ? (
    <Link href={branch.logHref} className="font-semibold text-primary hover:underline">
      View log
    </Link>
  ) : null;

  return (
    <article
      aria-label={branch.name}
      className={cn(
        "flex flex-col gap-2.5 rounded-xl border bg-card p-4",
        branch.stage === "production" && "border-t-[3px] border-t-primary",
      )}
    >
      <div className="flex items-center gap-2">
        {branch.href ? (
          <Link href={branch.href} className="min-w-0 grow font-semibold [overflow-wrap:anywhere] hover:underline">
            {branch.name}
          </Link>
        ) : (
          <span className="min-w-0 grow font-semibold [overflow-wrap:anywhere]">{branch.name}</span>
        )}
        <StatusPill status={branch.status} />
        {menu && <div className="-my-2 -mr-2.5 shrink-0">{menu}</div>}
      </div>

      {branch.commit && (
        <p className="truncate text-[13px] text-secondary-foreground">
          <span className="font-mono text-muted-foreground">{branch.commit.sha}</span> {branch.commit.message}
        </p>
      )}

      {branch.building && (
        <div className="flex flex-col gap-1.5">
          {/* No value: it moves, but never claims how far along the build is. */}
          <div
            role="progressbar"
            aria-label="Building"
            aria-describedby={stepId}
            className="relative h-1 overflow-hidden rounded bg-muted"
          >
            <div className="absolute inset-y-0 left-0 w-[30%] animate-indeterminate rounded bg-status-warning motion-reduce:animate-none" />
          </div>
          <p id={stepId} className="text-xs text-muted-foreground">
            {branch.building.step ?? "Starting…"}
          </p>
        </div>
      )}
      {branch.queued && (
        <p className="text-xs text-muted-foreground">Waiting for the server, which runs one job at a time</p>
      )}

      {branch.copied && (
        <p className="inline-flex items-center gap-1.5 self-start rounded-md bg-muted px-2 py-1 text-xs text-secondary-foreground">
          <Copy aria-hidden className="size-3.5" />
          {branch.copied}
        </p>
      )}

      {branch.memory && (
        <dl className="grid grid-cols-2 gap-2">
          <Reading term="Memory" value={branch.memory} />
          <Reading term="Last backup" value={branch.lastBackup ?? "None yet"} />
        </dl>
      )}

      {(branch.outcome || link) && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
          <span>{branch.outcome}</span>
          {link}
        </div>
      )}
    </article>
  );
}

function Reading({ term, value }: { term: string; value: string }) {
  return (
    <div className="rounded-lg bg-muted/60 px-2.5 py-2">
      <dt className="text-[11px] font-medium text-muted-foreground">{term}</dt>
      <dd className="font-semibold">{value}</dd>
    </div>
  );
}
