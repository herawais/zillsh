"use client";

import { useState } from "react";
import { DownloadBackupDialog, RestoreBackupDialog, type BackupRef } from "@/components/backup-controls";
import { DataList } from "@/components/kit/data-list";
import { StatusPill, statusWords } from "@/components/kit/status-pill";
import type { components } from "@/lib/api/schema";

/** A backup with its time and sizes formatted by the server, so both render the same text. */
export type BackupRow = components["schemas"]["BackupDto"] & {
  label: string;
  database: string;
  files: string;
};

/**
 * An instance's backups, newest first. Each finished one has a "⋯" with
 * Download, for owners and admins, and Restore…, for owners.
 */
export function BackupsList({
  teamId,
  instance,
  backups,
  canDownload,
  canRestore,
}: {
  teamId: string;
  instance: { id: string; hostname: string };
  backups: BackupRow[];
  canDownload: boolean;
  canRestore: boolean;
}) {
  const [downloading, setDownloading] = useState<BackupRef | null>(null);
  const [restoring, setRestoring] = useState<BackupRef | null>(null);
  const ref = (backup: BackupRow) => ({ id: backup.id, label: backup.label });

  return (
    <>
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
        empty="No backups yet."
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
