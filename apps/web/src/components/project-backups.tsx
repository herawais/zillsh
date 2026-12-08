"use client";

import { useState } from "react";
import { DataList } from "@/components/kit/data-list";
import { ListToolbar } from "@/components/kit/list-toolbar";
import { StatusPill, statusWords } from "@/components/kit/status-pill";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { components } from "@/lib/api/schema";

type Status = components["schemas"]["BackupDto"]["status"];

/** A backup as its row shows it, with its time and sizes already in words (formatted by the server). */
export type BackupRow = {
  id: string;
  /** Its instance, where it can be downloaded or restored. */
  href: string;
  branch: string;
  kind: "scheduled" | "manual";
  status: Status;
  when: string;
  database: string;
  files: string;
};

/** The backups of a project's instances, newest first: search by branch, filter by status. */
export function ProjectBackups({ backups }: { backups: BackupRow[] }) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<Status | "all">("all");

  const needle = query.trim().toLowerCase();
  const shown = backups.filter(
    (backup) => (status === "all" || backup.status === status) && backup.branch.toLowerCase().includes(needle),
  );

  return (
    <>
      <ListToolbar
        search={{ placeholder: "Search backups", value: query, onChange: setQuery }}
        filters={
          <NativeSelect
            aria-label="Status"
            value={status}
            onChange={(event) => setStatus(event.target.value as Status | "all")}
          >
            <NativeSelectOption value="all">All statuses</NativeSelectOption>
            {Object.entries(statusWords.backup).map(([value, word]) => (
              <NativeSelectOption key={value} value={value}>
                {word}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        }
        count={`${shown.length} ${shown.length === 1 ? "backup" : "backups"}`}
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
        rows={shown}
        rowKey={(backup) => backup.id}
        rowHref={(backup) => backup.href}
        empty={
          backups.length === 0
            ? "No backups yet. Production is backed up daily once the team has backup storage."
            : "No backups match the search."
        }
      />
    </>
  );
}
