"use client";

import { DataList } from "@/components/kit/data-list";
import { ListToolbar } from "@/components/kit/list-toolbar";
import { useListParam } from "@/components/kit/pager";
import { StatusPill, statusWords } from "@/components/kit/status-pill";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { components } from "@/lib/api/schema";

type Status = components["schemas"]["BackupDto"]["status"];

/** A backup as its row shows it, with its time and sizes already in words (formatted by the server). */
export type BackupRow = {
  id: string;
  /** Its instance, where it can be downloaded or restored; none once the instance is removed. */
  href?: string;
  /** Its branch, or its host name once the instance is removed. */
  branch: string;
  kind: "scheduled" | "manual";
  status: Status;
  when: string;
  database: string;
  files: string;
};

/**
 * A page of the backups of a project's instances, newest first: search by host
 * name, which holds the branch's, and filter by status (the API does, through
 * ?q= and ?status=), page through them, open one's instance.
 */
export function ProjectBackups({
  backups,
  total,
  searching,
}: {
  backups: BackupRow[];
  /** All the backups the search and filter match, on every page. */
  total: number;
  searching: boolean;
}) {
  const [query, setQuery] = useListParam("q", 300);
  const [status, setStatus] = useListParam("status");

  return (
    <>
      <ListToolbar
        search={{ placeholder: "Search backups", value: query, onChange: setQuery }}
        filters={
          <NativeSelect aria-label="Status" value={status} onChange={(event) => setStatus(event.target.value)}>
            <NativeSelectOption value="">All statuses</NativeSelectOption>
            {Object.entries(statusWords.backup).map(([value, word]) => (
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
          { header: "Time", cell: (backup) => backup.when },
          { header: "Branch", cell: (backup) => <span className="font-mono text-[13px]">{backup.branch}</span> },
          { header: "Kind", cell: (backup) => (backup.kind === "manual" ? "Manual" : "Scheduled") },
          { header: "Status", cell: (backup) => <StatusPill status={statusWords.backup[backup.status]} /> },
          { header: "Database", cell: (backup) => backup.database, align: "end" },
          { header: "Files", cell: (backup) => backup.files, align: "end" },
        ]}
        rows={backups}
        rowKey={(backup) => backup.id}
        rowHref={(backup) => backup.href}
        empty={
          searching
            ? "No backups match the search."
            : "No backups yet. Production is backed up daily once the team has backup storage."
        }
      />
    </>
  );
}
