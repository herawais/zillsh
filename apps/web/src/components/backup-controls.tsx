"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState } from "react";
import { AutoRefresh } from "@/components/auto-refresh";
import { Alert, AlertDescription } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useApiCall } from "@/hooks/use-api-call";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";

function ErrorText({ error }: { error?: string }) {
  return error ? (
    <p role="alert" className="mt-1 text-sm whitespace-normal text-destructive">
      {error}
    </p>
  ) : null;
}

/** Queues a manual backup of a branch's instance. */
export function BackUpNow({ teamId, projectId, branch }: { teamId: string; projectId: string; branch: string }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const { pending, error, run } = useApiCall();
  return (
    <div>
      <Button
        disabled={!hydrated || pending}
        onClick={() =>
          run(
            () =>
              api.POST("/teams/{teamId}/projects/{projectId}/branches/{branch}/backups", {
                params: { path: { teamId, projectId, branch } },
              }),
            () => router.refresh(),
          )
        }
      >
        {pending ? "Starting…" : "Back up now"}
      </Button>
      {error && (
        <Alert variant="destructive" className="mt-3">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}

/** Asks for a backup's two pre-signed links (valid 15 minutes) and shows them. */
export function DownloadBackup({ teamId, backupId, label }: { teamId: string; backupId: string; label: string }) {
  const hydrated = useHydrated();
  const { pending, error, run } = useApiCall();
  const [links, setLinks] = useState<{ database: string; filestore: string }>();

  if (links) {
    return (
      <span className="inline-flex flex-wrap gap-3 text-sm">
        <a href={links.database} download className="underline underline-offset-4">
          Database
        </a>
        <a href={links.filestore} download className="underline underline-offset-4">
          Files
        </a>
        <span className="text-muted-foreground">for 15 minutes</span>
      </span>
    );
  }
  return (
    <>
      <Button
        variant="outline"
        size="sm"
        aria-label={`Download ${label}`}
        disabled={!hydrated || pending}
        onClick={() =>
          run(
            () =>
              api.GET("/teams/{teamId}/backups/{backupId}/download", {
                params: { path: { teamId, backupId } },
              }),
            setLinks,
          )
        }
      >
        Download
      </Button>
      <ErrorText error={error} />
    </>
  );
}

/** Restores a backup into an instance, after its host name is typed. */
export function RestoreBackup({
  teamId,
  backupId,
  instance,
  label,
}: {
  teamId: string;
  backupId: string;
  instance: { id: string; hostname: string };
  label: string;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const { pending, error, run } = useApiCall();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [watching, setWatching] = useState(false);
  const id = useId();

  // The instance turns "deploying" only once the restore starts, seconds later: until
  // then this keeps the page fresh, and the section's own refresh takes over.
  useEffect(() => {
    if (!watching) return;
    const timer = setTimeout(() => setWatching(false), 30_000);
    return () => clearTimeout(timer);
  }, [watching]);

  return (
    <>
    {watching && <AutoRefresh every={2000} />}
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        setTyped("");
      }}
    >
      <AlertDialogTrigger render={<Button variant="outline" size="sm" />} disabled={!hydrated} aria-label={`Restore ${label}`}>
        Restore
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Restore the backup of {label}?</AlertDialogTitle>
          <AlertDialogDescription>
            The instance&apos;s database and files are replaced by the backup&apos;s. Whatever
            changed since is lost.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Field>
          <FieldLabel htmlFor={`${id}-confirm`}>
            Type <span className="font-mono">{instance.hostname}</span> to confirm
          </FieldLabel>
          <Input id={`${id}-confirm`} autoComplete="off" value={typed} onChange={(event) => setTyped(event.target.value)} />
        </Field>
        <ErrorText error={error} />
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={pending || typed !== instance.hostname}
            onClick={() =>
              run(
                () =>
                  api.POST("/teams/{teamId}/backups/{backupId}/restore", {
                    params: { path: { teamId, backupId } },
                    body: { instanceId: instance.id, confirm: typed },
                  }),
                () => {
                  setOpen(false);
                  setWatching(true);
                  router.refresh();
                },
              )
            }
          >
            {pending ? "Restoring…" : "Restore"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    </>
  );
}
