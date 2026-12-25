"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition, type FormEvent } from "react";
import { toast } from "sonner";
import { CopyField } from "@/components/copy-field";
import { ConfirmDialog } from "@/components/kit/confirm-dialog";
import { DataList } from "@/components/kit/data-list";
import { PageMessage } from "@/components/kit/empty-state";
import { ListHeading } from "@/components/kit/list-heading";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";
import { apiErrorMessage } from "@/lib/api/error-message";
import type { components } from "@/lib/api/schema";
import { fieldErrors } from "@/lib/field-errors";

export type SubmoduleKey = components["schemas"]["SubmoduleKeyDto"];
type Conflict = components["schemas"]["SubmoduleKeyConflictDto"];

const namesOf = (instances: SubmoduleKey["instances"]) => instances.map(({ name }) => name).join(", ");

/**
 * The team's Settings → Submodule keys tab (decision 0018): a row per key with
 * the submodule's repository and the instances whose repositories chose it.
 * Owners and admins add one by its URL, show its public key again, and delete
 * it. The API refuses developers even the list: one who opens the URL is told so.
 */
export function SubmoduleKeys({ teamId, submoduleKeys }: { teamId: string; submoduleKeys: SubmoduleKey[] | null }) {
  const hydrated = useHydrated();
  const [adding, setAdding] = useState(false);
  const [showing, setShowing] = useState<SubmoduleKey | null>(null);
  const [deleting, setDeleting] = useState<SubmoduleKey | null>(null);

  if (submoduleKeys === null) {
    return <PageMessage>Only owners and admins see the team&apos;s submodule keys.</PageMessage>;
  }
  const addButton = (
    <Button variant="outline" disabled={!hydrated} onClick={() => setAdding(true)}>
      Add submodule key
    </Button>
  );
  return (
    <div className="flex flex-col gap-4">
      <ListHeading
        title="Submodule keys"
        count={submoduleKeys.length}
        description="For private Git submodules, a key each. A repository uses only the keys chosen on it, in its instance's Repositories tab."
        action={submoduleKeys.length > 0 && addButton}
      />
      <DataList
        kind="secondary"
        columns={[
          { header: "Submodule", cell: (key) => <span className="font-medium">{key.name}</span> },
          {
            header: "URL",
            cell: (key) => (
              <span className="block max-w-96 truncate font-mono text-mono text-muted-foreground" title={key.url}>
                {key.url}
              </span>
            ),
          },
          {
            header: "Used by",
            cell: (key) =>
              key.instances.length > 0 ? (
                <span className="block max-w-72 truncate" title={namesOf(key.instances)}>
                  {key.instances.map(({ id, name }, index) => (
                    <span key={id}>
                      {index > 0 && ", "}
                      <Link
                        href={`/teams/${teamId}/instances/${id}/repositories`}
                        className="font-medium text-primary hover:underline"
                      >
                        {name}
                      </Link>
                    </span>
                  ))}
                </span>
              ) : (
                <span className="text-muted-foreground">No instance</span>
              ),
          },
        ]}
        rows={submoduleKeys}
        rowKey={(key) => key.id}
        rowLabel={(key) => key.name}
        rowMenu={(key) => [
          { label: "Show public key", onClick: () => setShowing(key) },
          { label: "Delete…", destructive: true, onClick: () => setDeleting(key) },
        ]}
        empty={
          <div className="flex flex-col items-center gap-3">
            <p>No submodule key yet. Public submodules need none.</p>
            {addButton}
          </div>
        }
      />
      <AddSubmoduleKeyDialog teamId={teamId} open={adding} onOpenChange={setAdding} />
      <Dialog open={showing !== null} onOpenChange={(open) => !open && setShowing(null)}>
        <DialogContent className="sm:max-w-lg" showCloseButton={false}>
          {showing && <PublicKey submoduleKey={showing} title={`Public key for ${showing.name}`} />}
        </DialogContent>
      </Dialog>
      <DeleteSubmoduleKeyDialog
        teamId={teamId}
        submoduleKey={deleting}
        onOpenChange={(open) => !open && setDeleting(null)}
      />
    </div>
  );
}

/** A key's public part, and where it goes on GitHub: the end of adding one, and Show public key. */
function PublicKey({ submoduleKey, title }: { submoduleKey: SubmoduleKey; title: string }) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>
          Add it to {submoduleKey.name} as a read-only deploy key. Zillsh keeps the private key, and never shows it.
        </DialogDescription>
      </DialogHeader>
      <CopyField label="Public key" value={submoduleKey.publicKey} />
      <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
        <li>On GitHub, open {submoduleKey.name}, then Settings → Deploy keys → Add deploy key.</li>
        <li>Paste the key, and leave Allow write access off.</li>
        <li>In Zillsh, choose this key on the repositories that have the submodule.</li>
      </ol>
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />}>Close</DialogClose>
      </DialogFooter>
    </>
  );
}

/** Adds a key by the submodule's URL, then shows its public key to add on the git host. */
export function AddSubmoduleKeyDialog({
  teamId,
  open,
  onOpenChange,
  onAdded,
}: {
  teamId: string;
  open: boolean;
  onOpenChange(open: boolean): void;
  onAdded?(key: SubmoduleKey): void;
}) {
  const [added, setAdded] = useState<SubmoduleKey>();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setAdded(undefined);
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-lg" showCloseButton={false}>
        {added ? (
          <PublicKey submoduleKey={added} title={`Give Zillsh access to ${added.name}`} />
        ) : (
          // Mounted only while open: every opening starts from a blank form.
          open && (
            <AddForm
              teamId={teamId}
              onAdded={(key) => {
                setAdded(key);
                onAdded?.(key);
              }}
            />
          )
        )}
      </DialogContent>
    </Dialog>
  );
}

function AddForm({ teamId, onAdded }: { teamId: string; onAdded(key: SubmoduleKey): void }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const id = useId();
  const [url, setUrl] = useState("");
  const [errors, setErrors] = useState<ReturnType<typeof fieldErrors<"url">>>();
  const [pending, startTransition] = useTransition();
  const urlError = errors?.byField.url?.join(" ");

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrors(undefined);
    startTransition(async () => {
      try {
        const { data, error, response } = await api.POST("/teams/{teamId}/submodule-keys", {
          params: { path: { teamId } },
          body: { url: url.trim() },
        });
        if (!response.ok || !data) {
          // A 409 is about the URL too: the team has a key for it.
          setErrors(fieldErrors(error, ["url"] as const, () => (response.status === 409 ? "url" : undefined)));
          return;
        }
        onAdded(data);
        router.refresh();
      } catch {
        setErrors({ byField: {}, form: ["The dashboard cannot be reached. Try again."] });
      }
    });
  }

  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Add a submodule key</DialogTitle>
        <DialogDescription>
          Zillsh makes a key for one private submodule. You add its public part to the submodule&apos;s repository.
        </DialogDescription>
      </DialogHeader>
      <Field data-invalid={urlError ? true : undefined}>
        <FieldLabel htmlFor={`${id}-url`}>Submodule URL</FieldLabel>
        <Input
          id={`${id}-url`}
          required
          autoComplete="off"
          spellCheck={false}
          placeholder="git@github.com:acme/shared.git"
          className="font-mono"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          aria-invalid={urlError ? true : undefined}
          aria-describedby={[`${id}-url-hint`, urlError && `${id}-url-error`].filter(Boolean).join(" ")}
        />
        <FieldDescription id={`${id}-url-hint`}>
          Its SSH URL, as in .gitmodules. For a relative one, such as ../shared.git, the full URL it leads to.
        </FieldDescription>
        {urlError && <FieldError id={`${id}-url-error`}>{urlError}</FieldError>}
      </Field>
      {errors && errors.form.length > 0 && (
        <Alert variant="destructive">
          <AlertDescription>{errors.form.join(" ")}</AlertDescription>
        </Alert>
      )}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />} disabled={pending}>
          Cancel
        </DialogClose>
        <Button type="submit" disabled={!hydrated || pending}>
          {pending ? "Adding…" : "Add key"}
        </Button>
      </DialogFooter>
    </form>
  );
}

/**
 * Deletes a key, after asking. One that repositories chose says whose: the
 * page's list, or the API's refusal when a repository chose it since.
 */
function DeleteSubmoduleKeyDialog({
  teamId,
  submoduleKey,
  onOpenChange,
}: {
  teamId: string;
  /** The key to delete; null closes the dialog. */
  submoduleKey: SubmoduleKey | null;
  onOpenChange(open: boolean): void;
}) {
  const router = useRouter();
  const [refused, setRefused] = useState<SubmoduleKey["instances"]>();
  const instances = refused ?? submoduleKey?.instances ?? [];
  return (
    <ConfirmDialog
      title={`Delete the key for ${submoduleKey?.name ?? ""}?`}
      description={
        instances.length > 0
          ? `Repositories of ${namesOf(instances)} use it. Their next update fails if they still have this submodule. What runs now stays as it is.`
          : "No repository uses it. A new key for this submodule has to be added on the git host again."
      }
      confirmLabel="Delete key"
      destructive
      open={submoduleKey !== null}
      onOpenChange={(open) => {
        if (!open) setRefused(undefined);
        onOpenChange(open);
      }}
      onConfirm={async () => {
        if (!submoduleKey) return;
        let result;
        try {
          result = await api.DELETE("/teams/{teamId}/submodule-keys/{keyId}", {
            params: { path: { teamId, keyId: submoduleKey.id } },
            // Only what the dialog said is confirmed.
            body: { confirm: instances.length > 0 },
          });
        } catch {
          throw new Error("The dashboard cannot be reached. Try again.");
        }
        if (!result.response.ok) {
          const conflict = result.response.status === 409 ? (result.error as Partial<Conflict>) : undefined;
          if (conflict?.code === "in_use") setRefused(conflict.instances);
          throw new Error(apiErrorMessage(result.error));
        }
        toast.success(`The key for ${submoduleKey.name} is deleted.`);
        router.refresh();
      }}
    />
  );
}

/**
 * Which of the team's keys a repository uses, as boxes, with Add submodule key.
 * Renders nothing while the team has no key: the first is added in Settings.
 */
export function SubmoduleKeyChoice({
  submoduleKeys,
  value,
  onChange,
  onAdd,
}: {
  submoduleKeys: SubmoduleKey[];
  value: string[];
  onChange(ids: string[]): void;
  /** Opens an AddSubmoduleKeyDialog, which the caller renders outside its own form. */
  onAdd(): void;
}) {
  const id = useId();
  if (submoduleKeys.length === 0) return null;
  return (
    <FieldSet className="gap-3" aria-describedby={`${id}-hint`}>
      <FieldLegend variant="label">Submodule keys</FieldLegend>
      <FieldDescription id={`${id}-hint`}>
        For its private submodules. Its deploys can read the repositories chosen here.
      </FieldDescription>
      <div className="grid max-h-36 gap-2 overflow-y-auto">
        {submoduleKeys.map((key) => (
          <Field key={key.id} orientation="horizontal">
            <Checkbox
              id={`${id}-${key.id}`}
              checked={value.includes(key.id)}
              onCheckedChange={(checked) =>
                onChange(checked ? [...value, key.id] : value.filter((chosen) => chosen !== key.id))
              }
            />
            <FieldLabel htmlFor={`${id}-${key.id}`} className="min-w-0 font-normal">
              <span className="truncate" title={key.url}>
                {key.name}
              </span>
            </FieldLabel>
          </Field>
        ))}
      </div>
      <Button type="button" variant="outline" size="sm" className="self-start" onClick={onAdd}>
        Add submodule key
      </Button>
    </FieldSet>
  );
}
