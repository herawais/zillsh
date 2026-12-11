"use client";

import { useEffect, useRef, useState } from "react";
import { DataList } from "@/components/kit/data-list";
import { ListHeading } from "@/components/kit/list-heading";
import { StatusPill, statusWords } from "@/components/kit/status-pill";
import { LogPanel } from "@/components/log-panel";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";
import { duration, formatMoment } from "@/lib/format";
import { triggerWords, upgradeWords } from "@/lib/update";

type Update = components["schemas"]["UpdateLogDto"];

const databaseWords: Record<Update["database"], string> = {
  create: "Created by this update",
  keep: "Kept",
  copy: "Replaced by a copy",
};

/**
 * An update's page, under the Updates tab: what started it, the module upgrade,
 * its database, the commit of each repository, the modules it skipped, and its
 * live log. While it is queued or running it asks the API once a second for the
 * log after what it has (docs/api/logs.md). `copiedFrom` names the instance a
 * copy came from.
 */
export function UpdateView({
  teamId,
  initialUpdate,
  copiedFrom,
}: {
  teamId: string;
  initialUpdate: Update;
  copiedFrom?: string;
}) {
  const [update, setUpdate] = useState(initialUpdate);
  const logLength = useRef(initialUpdate.logLength);
  const active = update.status === "queued" || update.status === "running";
  const { id: updateId, instanceId } = initialUpdate;

  useEffect(() => {
    if (!active) return;
    let stopped = false;
    (async () => {
      // One request at a time, so a part of the log never arrives twice.
      while (!stopped) {
        await new Promise((resolve) => setTimeout(resolve, 1000));
        if (stopped) break;
        const { data } = await api
          .GET("/teams/{teamId}/instances/{instanceId}/updates/{updateId}", {
            params: { path: { teamId, instanceId, updateId }, query: { logOffset: logLength.current } },
          })
          .catch(() => ({ data: undefined })); // a missed poll is retried by the next
        if (stopped || !data) continue;
        logLength.current = data.logLength;
        setUpdate((previous) => ({ ...data, log: previous.log + data.log }));
      }
    })();
    return () => {
      stopped = true;
    };
  }, [active, teamId, instanceId, updateId]);

  const facts: [string, string][] = [
    ["Trigger", triggerWords[update.trigger]],
    ["Queued", formatMoment(update.createdAt)],
    [
      "Took",
      update.startedAt && update.finishedAt ? duration(update.startedAt, update.finishedAt) : active ? "In progress" : "–",
    ],
    ["Upgrade", upgradeWords(update.upgrade)],
    [
      "Database",
      update.database === "copy" ? `Replaced by a copy of ${copiedFrom ?? "another instance"}` : databaseWords[update.database],
    ],
  ];

  return (
    // The update, its commits as 36px rows, then its log, which fills the rest of the height.
    <div className="flex flex-1 flex-col pt-6">
      <section aria-label="Update" className="flex flex-col gap-3 rounded-xl border bg-card p-4">
        <div className="flex min-h-7 flex-wrap items-center gap-3">
          <h2 className="text-emphasis font-semibold">Update</h2>
          <StatusPill status={statusWords.update[update.status]} />
          {active && (
            <span className="text-xs text-muted-foreground">
              {update.currentStep ?? (update.status === "queued" ? "Waiting for the server" : "Starting")}
            </span>
          )}
        </div>
        <dl className="grid grid-cols-[repeat(auto-fit,minmax(160px,1fr))] gap-3">
          {facts.map(([label, value]) => (
            <div key={label} className="min-w-0">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="font-medium [overflow-wrap:anywhere]">{value}</dd>
            </div>
          ))}
        </dl>
        {update.skippedUpgrades.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Not installed, so not upgraded: <span className="font-mono">{update.skippedUpgrades.join(", ")}</span>
          </p>
        )}
      </section>

      <div className="flex flex-col gap-3 pt-6">
        <ListHeading title="Repositories" count={update.repositories.length} />
        <DataList
          kind="secondary"
          columns={[
            { header: "Repository", cell: (repository) => repository.name },
            {
              header: "Branch",
              cell: (repository) => <span className="font-mono text-mono font-normal">{repository.branch}</span>,
            },
            {
              header: "Commit",
              cell: (repository) => (
                <span className="inline-flex max-w-xl gap-2 truncate font-normal">
                  <span className="font-mono text-mono text-muted-foreground">{repository.commit.slice(0, 12)}</span>
                  {repository.commitMessage && <span className="truncate">{repository.commitMessage}</span>}
                </span>
              ),
            },
          ]}
          rows={update.repositories}
          rowKey={(repository) => repository.id}
          empty="No repository: the instance runs Odoo's own modules."
        />
      </div>

      <div className="flex flex-1 flex-col py-6">
        <LogPanel log={update.log} label="Update log" fill />
      </div>
    </div>
  );
}
