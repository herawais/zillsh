"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type ReactNode } from "react";
import { ConfirmDialog } from "@/components/kit/confirm-dialog";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldContent, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { api } from "@/lib/api/client";
import { orThrow } from "@/lib/api/error-message";
import type { FinalBackupStorage } from "@/lib/storages";

type Choices = { keepDatabase: boolean; keepFilestore: boolean; finalBackup: boolean; deleteBackups: boolean };

/**
 * What the confirm button says: the removal as chosen. "Remove shop",
 * "Back up and remove shop, keep its database and filestore", "Remove shop and
 * its backups".
 */
export function removalLabel(name: string, choices: Choices): string {
  const kept = [choices.keepDatabase && "database", choices.keepFilestore && "filestore"].filter(Boolean);
  return [
    choices.finalBackup ? `Back up and remove ${name}` : `Remove ${name}`,
    kept.length > 0 && `, keep its ${kept.join(" and ")}`,
    choices.deleteBackups && (kept.length > 0 ? ", delete its backups" : " and its backups"),
  ]
    .filter(Boolean)
    .join("");
}

/**
 * Removes an instance from its server, with its site, repositories and updates,
 * as chosen in four boxes (decision 0010, point 4): keep its database or its
 * filestore on the server, take a final backup first, or delete its backups.
 * A final backup is on by default for production, and needs a ready storage to
 * go to, the instance's own or else the team's default, which it names, and a
 * database; it and deleting the backups exclude each other. A production
 * instance asks for its name, typed. The boxes follow what the instance supports where it
 * runs (`supports`, decision 0017): in the cluster nothing is kept, so only a backup brings
 * it back. Opened from the record's "⋯" menu or its danger zone; once queued, the Instances list opens, and the removal's end, in
 * Activity and a toast, says where kept parts went.
 */
export function RemoveInstanceDialog({
  teamId,
  instance,
  hasDatabase,
  backupStorage,
  trigger,
  open,
  onOpenChange,
}: {
  teamId: string;
  instance: { id: string; name: string; production: boolean; supports: { backups: boolean; keepOnRemoval: boolean } };
  /** Whether an update has created its database yet. */
  hasDatabase: boolean;
  /** Where a final backup goes: the instance's storage, else the team's default; null when there is none. */
  backupStorage: FinalBackupStorage;
  trigger?: ReactNode;
  open?: boolean;
  onOpenChange?(open: boolean): void;
}) {
  const router = useRouter();
  const id = useId();
  const { backups, keepOnRemoval } = instance.supports;
  const canBackUpFirst = backups && backupStorage?.ready === true && hasDatabase;
  const initial = (): Choices => ({
    keepDatabase: false,
    keepFilestore: false,
    finalBackup: instance.production && canBackUpFirst,
    deleteBackups: false,
  });
  const [choices, setChoices] = useState(initial);

  // Each box, with why it is disabled when it is: then its reason shows in place of its description.
  const boxes: { key: keyof Choices; label: string; description: string; disabled?: string }[] = [
    {
      key: "keepDatabase",
      label: "Keep the database",
      description: "Renamed on its server so no instance uses it, and owned by postgres.",
      disabled: hasDatabase ? undefined : "It has no database yet.",
    },
    {
      key: "keepFilestore",
      label: "Keep the filestore",
      description: "Moved aside on its server, under /opt/zill/removed, and owned by root.",
    },
    {
      key: "finalBackup",
      label: "Take a final backup first",
      description: `To ${backupStorage?.name}. If it fails, the instance stays as it was.`,
      disabled: !backupStorage
        ? "The team has no backup storage."
        : !backupStorage.ready
          ? `${backupStorage.name}, where it backs up, isn't ready.`
          : !hasDatabase
            ? "It has no database to back up."
            : choices.deleteBackups
              ? "Not while its backups are deleted."
              : undefined,
    },
    {
      key: "deleteBackups",
      label: "Delete its backups",
      description: "From each storage that holds some, once it is removed.",
      disabled: choices.finalBackup ? "Not with a final backup." : undefined,
    },
  ];
  const offered = boxes.filter(({ key }) => (key === "keepDatabase" || key === "keepFilestore" ? keepOnRemoval : backups));

  const deleted = `repositories and updates are deleted, and its database and filestore${
    keepOnRemoval ? " unless kept." : " with them. Only a backup brings them back."
  }`;

  return (
    <ConfirmDialog
      title={`Remove ${instance.name}?`}
      description={
        instance.production
          ? `${instance.name} is a production instance. Its site, ${deleted}`
          : `Its site, ${deleted}`
      }
      confirmLabel={removalLabel(instance.name, choices)}
      destructive
      wide={offered.length > 0}
      typeToConfirm={instance.production ? instance.name : undefined}
      trigger={trigger}
      open={open}
      onOpenChange={(next) => {
        // Each opening starts from the defaults.
        if (next) setChoices(initial());
        onOpenChange?.(next);
      }}
      onConfirm={async () => {
        await orThrow(
          api.DELETE("/teams/{teamId}/instances/{instanceId}", {
            params: { path: { teamId, instanceId: instance.id } },
            body: { ...(instance.production && { confirmName: instance.name }), ...choices },
          }),
        );
        router.push(`/teams/${teamId}/instances`);
        router.refresh();
      }}
    >
      {offered.length > 0 && (
        <FieldGroup className="gap-3">
          {offered.map(({ key, label, description, disabled }) => (
            <Field key={key} orientation="horizontal" data-disabled={disabled !== undefined}>
              <Checkbox
                id={`${id}-${key}`}
                checked={choices[key]}
                disabled={disabled !== undefined}
                onCheckedChange={(on) => setChoices((now) => ({ ...now, [key]: on }))}
                aria-describedby={`${id}-${key}-hint`}
              />
              <FieldContent>
                <FieldLabel htmlFor={`${id}-${key}`} className="font-normal">
                  {label}
                </FieldLabel>
                <FieldDescription id={`${id}-${key}-hint`}>{disabled ?? description}</FieldDescription>
              </FieldContent>
            </Field>
          ))}
        </FieldGroup>
      )}
    </ConfirmDialog>
  );
}
