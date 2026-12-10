"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ConfirmDialog } from "@/components/kit/confirm-dialog";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { api } from "@/lib/api/client";
import { apiErrorMessage, orThrow } from "@/lib/api/error-message";

/** A backup a dialog acts on, with the time it was made, as its list shows it. */
export type BackupRef = { id: string; label: string };

type Links = { database: string; filestore: string };

/**
 * A backup's two files, as pre-signed links valid 15 minutes, asked for when the
 * dialog opens. Opened from the backup's row menu; `backup` null closes it.
 */
export function DownloadBackupDialog({
  teamId,
  backup,
  onClose,
}: {
  teamId: string;
  backup: BackupRef | null;
  onClose(): void;
}) {
  return (
    <AlertDialog open={backup !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent className="sm:max-w-md">
        {/* Mounted only while open: every opening asks for fresh links. */}
        {backup && <DownloadLinks teamId={teamId} backup={backup} />}
      </AlertDialogContent>
    </AlertDialog>
  );
}

function DownloadLinks({ teamId, backup }: { teamId: string; backup: BackupRef }) {
  const [links, setLinks] = useState<Links>();
  const [error, setError] = useState<string>();

  useEffect(() => {
    let stopped = false;
    api
      .GET("/teams/{teamId}/backups/{backupId}/download", { params: { path: { teamId, backupId: backup.id } } })
      .then(({ data, error }) => !stopped && (data ? setLinks(data) : setError(apiErrorMessage(error))))
      .catch(() => !stopped && setError("The dashboard cannot be reached. Try again."));
    return () => {
      stopped = true;
    };
  }, [teamId, backup.id]);

  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>Download the backup of {backup.label}</AlertDialogTitle>
        <AlertDialogDescription>
          The database and the files are two downloads. Each link works for 15 minutes.
        </AlertDialogDescription>
      </AlertDialogHeader>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : links ? (
        <p className="flex gap-4 text-sm">
          <a href={links.database} download className="font-semibold text-primary underline-offset-4 hover:underline">
            Database
          </a>
          <a href={links.filestore} download className="font-semibold text-primary underline-offset-4 hover:underline">
            Files
          </a>
        </p>
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          Getting the links…
        </p>
      )}
      <AlertDialogFooter>
        <AlertDialogCancel>Close</AlertDialogCancel>
      </AlertDialogFooter>
    </>
  );
}

/**
 * Restores a backup into an instance, after its host name is typed. Opened from
 * the backup's row menu; `backup` null closes it.
 */
export function RestoreBackupDialog({
  teamId,
  backup,
  instance,
  onClose,
}: {
  teamId: string;
  backup: BackupRef | null;
  instance: { id: string; hostname: string };
  onClose(): void;
}) {
  const router = useRouter();
  return (
    <ConfirmDialog
      title={`Restore the backup of ${backup?.label ?? ""}?`}
      description="The instance's database and files are replaced by the backup's. Whatever changed since is lost."
      confirmLabel="Restore"
      destructive
      typeToConfirm={instance.hostname}
      open={backup !== null}
      onOpenChange={(open) => !open && onClose()}
      onConfirm={async () => {
        if (!backup) return;
        await orThrow(
          api.POST("/teams/{teamId}/backups/{backupId}/restore", {
            params: { path: { teamId, backupId: backup.id } },
            body: { instanceId: instance.id, confirm: instance.hostname },
          }),
        );
        router.refresh();
      }}
    />
  );
}
