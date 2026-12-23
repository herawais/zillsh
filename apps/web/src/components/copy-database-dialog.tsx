"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState, type FormEvent } from "react";
import { upgradeOf, UpgradeChoice, type UpgradeValue } from "@/components/upgrade-choice";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useApiCall } from "@/hooks/use-api-call";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";

type Instance = Pick<components["schemas"]["InstanceDto"], "id" | "name" | "serverId" | "serverName" | "odooVersion" | "supports">;
type Source = { id: string; name: string; hostname: string };

/**
 * "Copy database from…": makes this instance's database and files a
 * neutralized copy of another instance's, on the same server at the same Odoo
 * version, then upgrades modules (all by default). Never offered on production.
 * The dialog names what gets replaced before anything happens; the copy opens
 * its update's page.
 */
export function CopyDatabaseDialog({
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
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" showCloseButton={false}>
        {/* Mounted only while open: every opening lists the sources afresh. */}
        {open && <CopyForm teamId={teamId} instance={instance} onClose={() => onOpenChange(false)} />}
      </DialogContent>
    </Dialog>
  );
}

function CopyForm({ teamId, instance, onClose }: { teamId: string; instance: Instance; onClose(): void }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const id = useId();
  const [sources, setSources] = useState<Source[] | "error">();
  const [from, setFrom] = useState("");
  const [value, setValue] = useState<UpgradeValue>({ mode: "all", modules: "" });
  const [invalid, setInvalid] = useState<string>();
  const { pending, error, run } = useApiCall();

  useEffect(() => {
    let stopped = false;
    api
      .GET("/teams/{teamId}/instances", { params: { path: { teamId }, query: { limit: 100 } } })
      .then(({ data }) => {
        if (stopped) return;
        if (!data) return setSources("error");
        const same = data
          .filter((other) => other.id !== instance.id)
          .filter((other) => other.serverId === instance.serverId && other.odooVersion === instance.odooVersion)
          .map(({ id, name, hostname }) => ({ id, name, hostname }));
        setSources(same);
        setFrom(same[0]?.id ?? "");
      })
      .catch(() => !stopped && setSources("error"));
    return () => {
      stopped = true;
    };
  }, [teamId, instance.id, instance.serverId, instance.odooVersion]);

  const source = Array.isArray(sources) ? sources.find((other) => other.id === from) : undefined;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const parsed = upgradeOf(value);
    if ("error" in parsed) return setInvalid(parsed.error);
    if (!source) return;
    run(
      () =>
        api.POST("/teams/{teamId}/instances/{instanceId}/copy", {
          params: { path: { teamId, instanceId: instance.id } },
          body: { fromInstanceId: source.id, upgrade: parsed.upgrade },
        }),
      ({ update }) => {
        onClose();
        router.push(`/teams/${teamId}/instances/${instance.id}/updates/${update.id}`);
      },
    );
  }

  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Copy a database into {instance.name}</DialogTitle>
        <DialogDescription>
          From another instance on {instance.serverName} at Odoo {instance.odooVersion}. Odoo neutralizes the copy, and{" "}
          {instance.supports.mail ? "its mail is caught" : "it can't send any mail"}.
        </DialogDescription>
      </DialogHeader>
      {sources === undefined ? (
        <p role="status" className="text-sm text-muted-foreground">
          Finding the instances to copy from…
        </p>
      ) : sources === "error" ? (
        <p role="alert" className="text-sm text-destructive">
          The instances could not be listed. Close this and try again.
        </p>
      ) : sources.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          No other instance on {instance.serverName} runs Odoo {instance.odooVersion}, so there is nothing to copy
          from.
        </p>
      ) : (
        <>
          <Field>
            <FieldLabel htmlFor={`${id}-from`}>Copy from</FieldLabel>
            <NativeSelect
              id={`${id}-from`}
              value={from}
              onChange={(event) => setFrom(event.target.value)}
              aria-describedby={`${id}-from-hint`}
            >
              {sources.map((other) => (
                <NativeSelectOption key={other.id} value={other.id}>
                  {other.name} ({other.hostname})
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <FieldDescription id={`${id}-from-hint`}>
              Instances on {instance.serverName} at the same Odoo version.
            </FieldDescription>
          </Field>
          <UpgradeChoice
            value={value}
            onChange={(next) => {
              setValue(next);
              setInvalid(undefined);
            }}
            error={invalid}
          />
          {source && (
            <Alert variant="destructive">
              <AlertTitle>
                {instance.name}&apos;s database and files are replaced
              </AlertTitle>
              <AlertDescription>
                They become a copy of {source.name}&apos;s. Whatever {instance.name} holds now is lost, and Odoo
                restarts.
              </AlertDescription>
            </Alert>
          )}
        </>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />} disabled={pending}>
          Cancel
        </DialogClose>
        <Button type="submit" variant="destructive" disabled={!hydrated || pending || !source}>
          {pending ? "Copying…" : `Replace ${instance.name}'s database`}
        </Button>
      </DialogFooter>
    </form>
  );
}
