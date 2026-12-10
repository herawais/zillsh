"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition, type FormEvent, type ReactNode } from "react";
import { AdminPasswordDialog } from "@/components/admin-password-dialog";
import { upgradeOf, UpgradeChoice, type Upgrade, type UpgradeValue } from "@/components/upgrade-choice";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";
import { apiErrorMessage } from "@/lib/api/error-message";

type Instance = { id: string; name: string };

/**
 * Queues an Update now of `instance` and opens the update's page. When the
 * update creates the database again (a failed creation retried), the API sends
 * a new admin password: its dialog shows first, once, and Continue opens the
 * update. Render `dialog` somewhere that stays mounted.
 */
export function useUpdateNow(teamId: string, instance: Instance) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string>();
  const [created, setCreated] = useState<{ password: string; updateId: string }>();
  const updatePage = (updateId: string) => `/teams/${teamId}/instances/${instance.id}/updates/${updateId}`;

  /** Queues the update; `then` runs once it is queued, before the next page or dialog. */
  function start(upgrade: Upgrade, then?: () => void) {
    setError(undefined);
    startTransition(async () => {
      try {
        const { data, error, response } = await api.POST("/teams/{teamId}/instances/{instanceId}/updates", {
          params: { path: { teamId, instanceId: instance.id } },
          body: { upgrade },
        });
        if (!response.ok || !data) {
          setError(apiErrorMessage(error));
          return;
        }
        then?.();
        if (data.adminPassword) setCreated({ password: data.adminPassword, updateId: data.update.id });
        else startTransition(() => router.push(updatePage(data.update.id)));
      } catch {
        setError("The dashboard cannot be reached. Try again.");
      }
    });
  }

  const dialog: ReactNode = (
    <AdminPasswordDialog
      instanceName={instance.name}
      password={created?.password ?? null}
      onContinue={() => {
        if (!created) return;
        setCreated(undefined);
        router.push(updatePage(created.updateId));
      }}
    />
  );

  return { start, pending, error, clearError: () => setError(undefined), dialog };
}

/**
 * The record's Update now: the module upgrade to run (none by default), then
 * Update now, which restarts Odoo. Opens the update's page.
 */
export function UpdateNowDialog({
  teamId,
  instance,
  open,
  onOpenChange,
}: {
  teamId: string;
  instance: Instance;
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const hydrated = useHydrated();
  const [value, setValue] = useState<UpgradeValue>({ mode: "none", modules: "" });
  const [invalid, setInvalid] = useState<string>();
  const update = useUpdateNow(teamId, instance);

  function close() {
    setValue({ mode: "none", modules: "" });
    setInvalid(undefined);
    update.clearError();
    onOpenChange(false);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = upgradeOf(value);
    if ("error" in parsed) {
      setInvalid(parsed.error);
      return;
    }
    setInvalid(undefined);
    update.start(parsed.upgrade, close);
  }

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => !update.pending && (next ? onOpenChange(true) : close())}>
        <DialogContent className="sm:max-w-lg" showCloseButton={false}>
          <form method="post" onSubmit={onSubmit} className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Update {instance.name} now</DialogTitle>
              <DialogDescription>
                Brings every repository to its branch&apos;s latest commit, installs their requirements and restarts
                Odoo. Users are disconnected for the restart.
              </DialogDescription>
            </DialogHeader>
            <UpgradeChoice
              value={value}
              onChange={(next) => {
                setValue(next);
                setInvalid(undefined);
              }}
              error={invalid}
            />
            {update.error && (
              <p role="alert" className="text-sm text-destructive">
                {update.error}
              </p>
            )}
            <DialogFooter>
              <DialogClose render={<Button type="button" variant="outline" />} disabled={update.pending}>
                Cancel
              </DialogClose>
              <Button type="submit" disabled={!hydrated || update.pending}>
                {update.pending ? "Updating…" : "Update now"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {update.dialog}
    </>
  );
}
