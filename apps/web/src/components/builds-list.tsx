"use client";

import { useState } from "react";
import { DataList } from "@/components/kit/data-list";
import { ListToolbar } from "@/components/kit/list-toolbar";
import { StatusPill, statusWords } from "@/components/kit/status-pill";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { components } from "@/lib/api/schema";

type Status = components["schemas"]["BuildDto"]["status"];

/** A build as its row shows it, with times already in words (formatted by the server). */
export type BuildRow = {
  id: string;
  href: string;
  branch: string;
  commit: string | null;
  commitMessage: string | null;
  trigger: "push" | "manual";
  status: Status;
  queued: string;
  took: string | null;
};

/** A project's builds, newest first: search by branch or commit, filter by status, open one. */
export function BuildsList({ builds }: { builds: BuildRow[] }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<Status | "all">("all");

  const needle = query.trim().toLowerCase();
  const shown = builds.filter(
    (build) =>
      (status === "all" || build.status === status) &&
      `${build.branch} ${build.commit ?? ""} ${build.commitMessage ?? ""}`.toLowerCase().includes(needle),
  );

  return (
    <>
      <ListToolbar
        search={{ placeholder: "Search builds", value: query, onChange: setQuery }}
        filters={
          <NativeSelect
            aria-label="Status"
            value={status}
            onChange={(event) => setStatus(event.target.value as Status | "all")}
          >
            <NativeSelectOption value="all">All statuses</NativeSelectOption>
            {Object.entries(statusWords.build).map(([value, word]) => (
              <NativeSelectOption key={value} value={value}>
                {word}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        }
        count={`${shown.length} ${shown.length === 1 ? "build" : "builds"}`}
      />
      <DataList
        columns={[
          {
            header: "Commit",
            cell: (build) => (
              <span className="inline-flex max-w-96 gap-2 truncate">
                <span className="font-mono text-[13px]">{build.commit ?? "pending"}</span>
                {build.commitMessage && <span className="truncate font-normal">{build.commitMessage}</span>}
              </span>
            ),
          },
          { header: "Branch", cell: (build) => <span className="font-mono text-[13px]">{build.branch}</span> },
          { header: "Trigger", cell: (build) => (build.trigger === "push" ? "Push" : "Manual") },
          { header: "Status", cell: (build) => <StatusPill status={statusWords.build[build.status]} /> },
          { header: "Queued", cell: (build) => build.queued },
          { header: "Took", cell: (build) => build.took ?? "–", align: "end" },
        ]}
        rows={shown}
        rowKey={(build) => build.id}
        rowHref={(build) => build.href}
        empty={builds.length === 0 ? "No builds yet." : "No builds match the search."}
      />
    </>
  );
}
