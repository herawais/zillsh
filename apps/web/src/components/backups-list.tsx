"use client";

import { DatabaseBackup as DatabaseBackupIcon } from "lucide-react";
import { useState } from "react";
import { DownloadBackupDialog, RestoreBackupDialog, type BackupRef } from "@/components/backup-controls";
import { DataList } from "@/components/kit/data-list";
import { ListToolbar } from "@/components/kit/list-toolbar";
import { useListParam } from "@/components/kit/pager";
import { StatusPill, statusWords } from "@/components/kit/status-pill";
import { RunLogDialog, type RunLogRef } from "@/components/run-log-dialog";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { components } from "@/lib/api/schema";
import { contentsOf } from "@/lib/backups";

/** A backup with its time and sizes formatted by the server, so both render the same text. */
export type BackupRow = components["schemas"]["BackupDto"] & {
  label: string;
  database: string;
  files: string;
};

/** "Manual" or "Scheduled". */
const kindOf = (backup: BackupRow) => (backup.kind === "manual" ? "Manual" : "Scheduled");

/**
 * A page of an instance's backups, newest first, searched (by host name) and
 * filtered by status on the server through ?q= and ?status=, each with the
 * storage that holds it. A row opens its backup's log, for everyone (T-116),
 * live while it runs and at the error when it failed; a backup without a run
 * opens nothing. Each says what it holds, with its filestore or the database only
 * (decision 0015). Each finished one has a "⋯" with Download, for owners and
 * admins, Restore…, for owners, and New instance from this backup…, for those who
 * may create instances, which opens New instance with it chosen.
 */
export function BackupsList({
  teamId,
  instance,
  backups,
  total,
  searching,
  canDownload,
  canRestore,
  canCreate,
}: {
  teamId: string;
  /** The instance, and its server, where its backups run; what a restore does to it besides, as RestoreBackupDialog says. */
  instance: {
    id: string;
    hostname: string;
    serverId: string;
    serverName: string;
    neutralized: boolean;
    stopped: boolean;
  };
  backups: BackupRow[];
  /** All the backups the search and filter match, on every page. */
  total: number;
  searching: boolean;
  canDownload: boolean;
  canRestore: boolean;
  /** Whether the role may create instances, from a backup too. */
  canCreate: boolean;
}) {
  const [query, setQuery] = useListParam("q", 300);
  const [status, setStatus] = useListParam("status");
  const [downloading, setDownloading] = useState<BackupRef | null>(null);
  const [restoring, setRestoring] = useState<BackupRef | null>(null);
  const [logOf, setLogOf] = useState<RunLogRef | null>(null);
  const ref = (backup: BackupRow) => ({ id: backup.id, label: backup.label, filestore: backup.filestore });
  const logTitle = (backup: BackupRow) => `Log of the backup of ${backup.label}`;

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
      />
      <DataList
        pager={{ total }}
        columns={[
          { header: "Time", cell: (backup) => backup.label },
          { header: "Kind", cell: (backup) => kindOf(backup) },
          // With its filestore or the database only (decision 0015): a database-only one has no Files size.
          { header: "Contents", cell: (backup) => contentsOf(backup) },
          // Where it is: each backup stays in the storage it went to (decision 0011, point 6).
          { header: "Storage", cell: (backup) => backup.storageName },
          { header: "Database", cell: (backup) => backup.database, align: "end" },
          { header: "Files", cell: (backup) => backup.files, align: "end" },
          { header: "Status", cell: (backup) => <StatusPill status={statusWords.backup[backup.status]} /> },
        ]}
        rows={backups}
        rowKey={(backup) => backup.id}
        rowLabel={(backup) => backup.label}
        rowOpen={(backup) => {
          const runId = backup.runId;
          if (!runId) return undefined;
          return {
            label: logTitle(backup),
            onOpen: () =>
              setLogOf({
                serverId: instance.serverId,
                runId,
                title: logTitle(backup),
                description: `${kindOf(backup)} backup to ${backup.storageName}${backup.filestore ? "" : ", database only"}, run on ${instance.serverName}.`,
                words: statusWords.backup,
              }),
          };
        }}
        rowMenu={
          canDownload || canCreate
            ? (backup) =>
                backup.status !== "success"
                  ? []
                  : [
                      ...(canDownload ? [{ label: "Download", onClick: () => setDownloading(ref(backup)) }] : []),
                      ...(canRestore ? [{ label: "Restore…", onClick: () => setRestoring(ref(backup)) }] : []),
                      ...(canCreate
                        ? [
                            {
                              label: "New instance from this backup…",
                              href: `/teams/${teamId}/instances/new?backup=${backup.id}`,
                            },
                          ]
                        : []),
                    ]
            : undefined
        }
        icon={DatabaseBackupIcon}
        empty={searching ? "No backups match the search." : "No backups yet."}
      />
      <RunLogDialog teamId={teamId} run={logOf} onClose={() => setLogOf(null)} />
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
