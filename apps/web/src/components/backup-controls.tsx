"use client";

import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ConfirmDialog } from "@/components/kit/confirm-dialog";
import { StatusPill, statusWords } from "@/components/kit/status-pill";
import { useLiveEvents } from "@/components/live/use-live-events";
import { RunLogDialog, type RunLogRef } from "@/components/run-log-dialog";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useApiCall } from "@/hooks/use-api-call";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";
import { apiErrorMessage, orThrow } from "@/lib/api/error-message";
import type { components } from "@/lib/api/schema";
import { formatBytes } from "@/lib/format";

/**
 * A backup a dialog acts on, with the time it was made, as its list shows it,
 * and its contents: `filestore` false for a database-only one (decision 0015).
 */
export type BackupRef = { id: string; label: string; filestore: boolean };

type Links = components["schemas"]["DownloadDto"];

/**
 * Where a link of the API's answer points: an S3 backup's pre-signed URL as it
 * is; an SFTP or server folder backup's API path through the dashboard's /api,
 * which streams the file from its storage with the session cookie.
 */
export const downloadHref = (links: Pick<Links, "streamed">, link: string) => (links.streamed ? `/api${link}` : link);

/**
 * Download (decision 0015): a backup in Odoo's own formats, asked for when the
 * dialog opens. A full backup offers Odoo's zip (dump.sql, the filestore and
 * manifest.json) and its database alone, in pg_dump's custom format; a
 * database-only one its .dump. The zip is built before its first
 * download: Prepare starts that run, whose log opens in RunLogDialog, and its
 * link shows once the run has built it, live through the team's events. Links
 * are pre-signed for 15 minutes on S3, or for SFTP and server folders the API's
 * own paths, which stream the files through Zillsh. Opened from the backup's
 * row menu; `backup` null closes it.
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
    <Dialog open={backup !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-xl" showCloseButton={false}>
        {/* Mounted only while open: every opening asks for fresh links. */}
        {backup && <DownloadChoices teamId={teamId} backup={backup} />}
      </DialogContent>
    </Dialog>
  );
}

const linkLook = buttonVariants({ variant: "outline" });

function DownloadChoices({ teamId, backup }: { teamId: string; backup: BackupRef }) {
  const hydrated = useHydrated();
  const [links, setLinks] = useState<Links>();
  const [error, setError] = useState<string>();
  // Asks again for the links: after Prepare, and when the backup changes (its zip's run queued or ended).
  const [asked, setAsked] = useState(0);
  const [logOf, setLogOf] = useState<RunLogRef | null>(null);
  const prepare = useApiCall();
  // After Prepare, focus goes to its run's View log, which takes Prepare's place at the left.
  const logButton = useRef<HTMLButtonElement>(null);
  const [focusLog, setFocusLog] = useState(false);

  useEffect(() => {
    if (!focusLog || !logButton.current) return;
    logButton.current.focus();
    setFocusLog(false);
  }, [focusLog, links]);

  useEffect(() => {
    let stopped = false;
    api
      .GET("/teams/{teamId}/backups/{backupId}/download", { params: { path: { teamId, backupId: backup.id } } })
      .then(({ data, error }) => {
        if (stopped) return;
        if (data) {
          setLinks(data);
          setError(undefined);
        } else setError(apiErrorMessage(error));
      })
      .catch(() => !stopped && setError("The dashboard cannot be reached. Try again."));
    return () => {
      stopped = true;
    };
  }, [teamId, backup.id, asked]);

  useLiveEvents((event) => {
    if (event.type === "reset" || (event.type === "changed" && event.kind === "backup" && event.id === backup.id)) {
      setAsked((count) => count + 1);
    }
  });

  function startPrepare() {
    prepare.run(
      () => api.POST("/teams/{teamId}/backups/{backupId}/export", { params: { path: { teamId, backupId: backup.id } } }),
      () => {
        setFocusLog(true);
        setAsked((count) => count + 1);
      },
    );
  }

  function openLog(current: Links) {
    if (!current.zipRunId || !current.zipServerId) return;
    setLogOf({
      serverId: current.zipServerId,
      runId: current.zipRunId,
      title: `Log of Odoo's zip of the backup of ${backup.label}`,
      description: "Zillsh builds the zip from the backup and puts it beside it, in the same storage.",
      words: statusWords.zip,
    });
  }

  const viewLog = (current: Links) =>
    current.zipRunId &&
    current.zipServerId && (
      <Button ref={logButton} type="button" variant="ghost" onClick={() => openLog(current)}>
        View log
      </Button>
    );

  /**
   * The zip's action: its link once built, its run's status while it is built,
   * else Prepare; its last run's log first, always in the same place, so focus
   * comes back to it from the log even after the zip got ready meanwhile.
   */
  function zipAction(current: Links) {
    return (
      <>
        {viewLog(current)}
        {current.zip ? (
          <a
            href={downloadHref(current, current.zip)}
            download
            aria-label="Download Odoo backup (.zip)"
            className={linkLook}
          >
            Download
          </a>
        ) : current.zipBuilding ? (
          <StatusPill status={statusWords.zip.running} />
        ) : (
          <Button type="button" variant="outline" disabled={!hydrated || prepare.pending} onClick={startPrepare}>
            {prepare.pending ? "Preparing…" : current.zipRunId ? "Prepare again" : "Prepare"}
          </Button>
        )}
      </>
    );
  }

  /** What the zip's line says under its name, as it stands. */
  function zipState(current: Links) {
    if (current.zip) return current.zipBytes == null ? null : `Ready, ${formatBytes(current.zipBytes)}.`;
    if (current.zipBuilding) return "Zillsh is preparing it. Its link shows here once it's ready.";
    if (current.zipRunId) return "The last try failed: its log says why.";
    return "Zillsh prepares it once and keeps it beside the backup.";
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Download the backup of {backup.label}</DialogTitle>
        <DialogDescription>
          In Odoo&apos;s own formats.{" "}
          {links?.streamed
            ? "Zillsh streams them from the backup's storage."
            : links
              ? "Each link works for 15 minutes."
              : null}
        </DialogDescription>
      </DialogHeader>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : !links ? (
        <p role="status" className="text-sm text-muted-foreground">
          Getting the links…
        </p>
      ) : (
        <ul aria-label="Formats" className="divide-y rounded-lg border">
          {backup.filestore && (
            <Choice
              title="Odoo backup (.zip)"
              description="dump.sql, the filestore and manifest.json, as Odoo's database manager makes it. Restore it there or on odoo.sh."
              state={zipState(links)}
              error={prepare.error}
              action={zipAction(links)}
            />
          )}
          <Choice
            title="Database only (.dump)"
            description={
              backup.filestore
                ? "pg_dump's custom format, without the filestore. Odoo's database manager restores it too."
                : "pg_dump's custom format: this backup holds no filestore. Restore it in Odoo's database manager or on odoo.sh."
            }
            action={
              <a
                href={downloadHref(links, links.database)}
                download
                aria-label="Download database only (.dump)"
                className={linkLook}
              >
                Download
              </a>
            }
          />
        </ul>
      )}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>Close</DialogClose>
      </DialogFooter>
      <RunLogDialog teamId={teamId} run={logOf} onClose={() => setLogOf(null)} />
    </>
  );
}

/** A format of the Download dialog: its name and what it holds on the left, its action on the right. */
function Choice({
  title,
  description,
  state,
  error,
  action,
}: {
  title: string;
  description: string;
  state?: string | null;
  error?: string;
  action: ReactNode;
}) {
  return (
    <li data-format={title} className="flex items-center justify-between gap-4 p-4">
      <div className="grid min-w-0 gap-1">
        <p className="font-medium">{title}</p>
        <p className="text-sm text-muted-foreground">{description}</p>
        {/* Said as it changes: preparing, then ready or failed. */}
        {state && (
          <p aria-live="polite" className="text-sm text-muted-foreground">
            {state}
          </p>
        )}
        {error && (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-2">{action}</div>
    </li>
  );
}

/**
 * Restores a backup into an instance, after its host name is typed. A
 * database-only one replaces the database alone: the instance keeps its own
 * filestore, and the dialog says so. `neutralized` when the restored data are
 * neutralized, as off production in the cluster, and `stopped` while the instance
 * is: it says both. Opened from the backup's row menu;
 * `backup` null closes it.
 */
export function RestoreBackupDialog({
  teamId,
  backup,
  instance,
  onClose,
}: {
  teamId: string;
  backup: BackupRef | null;
  instance: { id: string; hostname: string; neutralized: boolean; stopped: boolean };
  onClose(): void;
}) {
  const router = useRouter();
  return (
    <ConfirmDialog
      title={`Restore the backup of ${backup?.label ?? ""}?`}
      description={[
        backup?.filestore === false
          ? "The instance's database is replaced by the backup's, which is database only: the instance keeps its own filestore. Whatever changed in the database since is lost."
          : "The instance's database and files are replaced by the backup's. Whatever changed since is lost.",
        instance.neutralized &&
          "As it isn't production, Odoo neutralizes the restored data: mail servers, scheduled actions and the like are turned off.",
        instance.stopped && "It stays stopped until someone starts it.",
      ]
        .filter(Boolean)
        .join(" ")}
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
