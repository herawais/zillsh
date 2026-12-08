"use client";

import { DataList } from "@/components/kit/data-list";
import { ListToolbar } from "@/components/kit/list-toolbar";
import { useListParam } from "@/components/kit/pager";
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

/**
 * A page of a project's builds, newest first: search by branch, commit or message
 * and filter by status (the API does, through ?q= and ?status=), page through
 * them, open one.
 */
export function BuildsList({
  builds,
  total,
  searching,
}: {
  builds: BuildRow[];
  /** All the builds the search and filter match, on every page. */
  total: number;
  searching: boolean;
}) {
  const [query, setQuery] = useListParam("q", 300);
  const [status, setStatus] = useListParam("status");

  return (
    <>
      <ListToolbar
        search={{ placeholder: "Search builds", value: query, onChange: setQuery }}
        filters={
          <NativeSelect aria-label="Status" value={status} onChange={(event) => setStatus(event.target.value)}>
            <NativeSelectOption value="">All statuses</NativeSelectOption>
            {Object.entries(statusWords.build).map(([value, word]) => (
              <NativeSelectOption key={value} value={value}>
                {word}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        }
        pager={{ total }}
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
        rows={builds}
        rowKey={(build) => build.id}
        rowHref={(build) => build.href}
        empty={searching ? "No builds match the search." : "No builds yet."}
      />
    </>
  );
}
