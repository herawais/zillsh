"use client";

import { useState } from "react";
import { DownloadBackupDialog, RestoreBackupDialog, type BackupRef } from "@/components/backup-controls";
import { DataList } from "@/components/kit/data-list";
import { ListToolbar } from "@/components/kit/list-toolbar";
import { useListParam } from "@/components/kit/pager";
import { StatusPill, statusWords } from "@/components/kit/status-pill";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { components } from "@/lib/api/schema";

/** A backup with its time and sizes formatted by the server, so both render the same text. */
export type BackupRow = components["schemas"]["BackupDto"] & {
  label: string;
  database: string;
  files: string;
};

/**
 * A page of an instance's backups, newest first, searched (by host name) and
 * filtered by status on the server through ?q= and ?status=. Each finished one
 * has a "⋯" with Download, for owners and admins, and Restore…, for owners.
 */
export function BackupsList({
  teamId,
  instance,
  backups,
  total,
  searching,
  canDownload,
  canRestore,
}: {
  teamId: string;
  instance: { id: string; hostname: string };
  backups: BackupRow[];
  /** All the backups the search and filter match, on every page. */
  total: number;
  searching: boolean;
  canDownload: boolean;
  canRestore: boolean;
}) {
  const [query, setQuery] = useListParam("q", 300);
  const [status, setStatus] = useListParam("status");
  const [downloading, setDownloading] = useState<BackupRef | null>(null);
  const [restoring, setRestoring] = useState<BackupRef | null>(null);
  const ref = (backup: BackupRow) => ({ id: backup.id, label: backup.label });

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
          { header: "Time", cell: (backup) => backup.label },
          { header: "Kind", cell: (backup) => (backup.kind === "manual" ? "Manual" : "Scheduled") },
          { header: "Database", cell: (backup) => backup.database, align: "end" },
          { header: "Files", cell: (backup) => backup.files, align: "end" },
          { header: "Status", cell: (backup) => <StatusPill status={statusWords.backup[backup.status]} /> },
        ]}
        rows={backups}
        rowKey={(backup) => backup.id}
        rowLabel={(backup) => backup.label}
        rowMenu={
          canDownload
            ? (backup) =>
                backup.status !== "success"
                  ? []
                  : [
                      { label: "Download", onClick: () => setDownloading(ref(backup)) },
                      ...(canRestore ? [{ label: "Restore…", onClick: () => setRestoring(ref(backup)) }] : []),
                    ]
            : undefined
        }
        empty={searching ? "No backups match the search." : "No backups yet."}
      />
      <DownloadBackupDialog teamId={teamId} backup={downloading} onClose={() => setDownloading(null)} />
      {canRestore && (
        <RestoreBackupDialog
          teamId={teamId}
          backup={restoring}
          instance={instance}
          onClose={() => setRestoring(null)}
        />
      )}
    </>
  );
}
