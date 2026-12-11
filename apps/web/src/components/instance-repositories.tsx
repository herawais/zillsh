"use client";

import { Check, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition, type FormEvent } from "react";
import { AttachRepositoryDialog, RepositoryAccess } from "@/components/attach-repository-dialog";
import { ConfirmDialog } from "@/components/kit/confirm-dialog";
import { RepositoryKindPill } from "@/components/kit/instance-pills";
import { ListHeading } from "@/components/kit/list-heading";
import { SortableList } from "@/components/kit/sortable-list";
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
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";
import { orThrow } from "@/lib/api/error-message";
import type { components } from "@/lib/api/schema";
import { fieldErrors } from "@/lib/field-errors";
import { timeAgo } from "@/lib/format";

type Repository = components["schemas"]["RepositoryDto"];
type Duplicate = components["schemas"]["DuplicateDto"];
type Update = components["schemas"]["UpdateDto"];
type Instance = { id: string; name: string; production: boolean; odooVersion: string };

/** Each module found in more than one repository, and the repository whose copy Odoo loads. */
export function duplicateWords(duplicates: Duplicate[]): string[] {
  return duplicates.map(
    ({ module, repositories: [first, ...others] }) => `${module}: ${first}'s copy loads, not ${others.join(" or ")}'s`,
  );
}

/**
 * An instance's Repositories tab: its repositories in addons path order, each
 * with its kind, branch, deployed commit and Update on push. Owners and admins
 * attach (the tab's action), drag rows into a new order, and edit, show the
 * deploy key and webhook of, or detach a row from its "⋯". Every change that
 * moves the server queues an update, which the notice above the list links to.
 */
export function InstanceRepositories({
  teamId,
  instance,
  repositories,
  duplicates,
  canManage,
  now,
}: {
  teamId: string;
  instance: Instance;
  repositories: Repository[];
  /** What the last update found in more than one repository. */
  duplicates: Duplicate[];
  canManage: boolean;
  /** The request's time, for "2 h ago". */
  now: number;
}) {
  const router = useRouter();
  const [attaching, setAttaching] = useState(false);
  const [editing, setEditing] = useState<Repository | null>(null);
  const [showing, setShowing] = useState<Repository | null>(null);
  const [detaching, setDetaching] = useState<Repository | null>(null);
  const [proposed, setProposed] = useState<string[] | null>(null);
  // What the API answered, shown until the page brings its own rows.
  const [saved, setSaved] = useState<{ rows: Repository[]; basis: Repository[] }>();
  const [queued, setQueued] = useState<{ text: string; update: Update | null }>();

  const current = saved?.basis === repositories ? saved.rows : repositories;
  const byId = new Map(current.map((repository) => [repository.id, repository]));
  const rows = proposed
    ? [...proposed.map((id) => byId.get(id)!), ...current.filter((repository) => !proposed.includes(repository.id))]
    : current;
  const base = `/teams/${teamId}/instances/${instance.id}`;

  function changed(text: string, update: Update | null) {
    setQueued({ text, update });
    router.refresh();
  }

  return (
    <div className="flex flex-col gap-3 pt-6">
      <ListHeading
        title="Repositories"
        count={repositories.length}
        description="In the order Odoo looks for modules: a module in two repositories loads from the first."
        action={
          canManage && (
            <Button variant="outline" onClick={() => setAttaching(true)}>
              Attach repository
            </Button>
          )
        }
      />
      {queued && (
        <p role="status" className="text-muted-foreground">
          {queued.text}
          {queued.update && (
            <>
              {" "}
              <Link href={`${base}/updates/${queued.update.id}`} className="font-medium text-primary hover:underline">
                View the update
              </Link>
            </>
          )}
        </p>
      )}
      {duplicates.length > 0 && (
        <Alert className="border-status-warning bg-status-warning-surface text-status-warning-text">
          <TriangleAlert aria-hidden />
          <AlertTitle>Modules in more than one repository</AlertTitle>
          <AlertDescription className="text-status-warning-text">
            <ul>
              {duplicateWords(duplicates).map((words) => (
                <li key={words}>{words}</li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
      <SortableList
        label="Repositories"
        rows={rows}
        rowKey={(repository) => repository.id}
        rowLabel={(repository) => repository.name}
        movable={(repository) => repository.kind === "addons"}
        onReorder={canManage ? setProposed : undefined}
        rowMenu={
          canManage
            ? (repository) => [
                { label: "Edit…", onClick: () => setEditing(repository) },
                { label: "Show deploy key and webhook", onClick: () => setShowing(repository) },
                { label: "Detach…", destructive: true, onClick: () => setDetaching(repository) },
              ]
            : undefined
        }
        columns={[
          {
            header: "Repository",
            // One line, as every list row: the URL beside the name, cut with its full text as title.
            cell: (repository) => (
              <div className="flex items-baseline gap-2">
                <span className="font-medium">{repository.name}</span>
                <span className="max-w-72 truncate font-mono text-mono text-muted-foreground" title={repository.url}>
                  {repository.url}
                </span>
              </div>
            ),
          },
          { header: "Kind", cell: (repository) => <RepositoryKindPill kind={repository.kind} /> },
          { header: "Branch", cell: (repository) => <span className="font-mono">{repository.branch}</span> },
          {
            header: "Deployed",
            cell: (repository) =>
              repository.deployedCommit ? (
                <div className="flex items-baseline gap-2">
                  <span className="max-w-72 truncate" title={repository.deployedMessage ?? undefined}>
                    <span className="font-mono text-muted-foreground">{repository.deployedCommit.slice(0, 7)}</span>{" "}
                    {repository.deployedMessage}
                  </span>
                  {repository.deployedAt && (
                    <span className="text-xs text-muted-foreground">{timeAgo(repository.deployedAt, now)}</span>
                  )}
                </div>
              ) : (
                <span className="text-muted-foreground">Not deployed yet</span>
              ),
          },
          {
            header: "Update on push",
            cell: (repository) =>
              repository.updateOnPush ? (
                <span className="inline-flex items-center gap-1.5">
                  <Check aria-hidden className="size-4 text-status-good" />
                  On
                </span>
              ) : (
                <span className="text-muted-foreground">Off</span>
              ),
          },
        ]}
        empty={
          canManage
            ? "No repository yet. Attach one: the instance runs Odoo's own modules until then."
            : "No repository yet: the instance runs Odoo's own modules."
        }
      />

      {canManage && (
        <>
          <AttachRepositoryDialog
            teamId={teamId}
            instance={instance}
            hasEnterprise={repositories.some((repository) => repository.kind === "enterprise")}
            open={attaching}
            onOpenChange={setAttaching}
          />
          <ConfirmDialog
            title="Save the new order?"
            description={`Odoo looks for modules in this order. Saving queues an update of ${instance.name}, which restarts Odoo.`}
            confirmLabel="Save order and update"
            open={proposed !== null}
            onOpenChange={(open) => !open && setProposed(null)}
            onConfirm={async () => {
              if (!proposed) return;
              const result = await orThrow(
                api.PUT("/teams/{teamId}/instances/{instanceId}/repositories/order", {
                  params: { path: { teamId, instanceId: instance.id } },
                  body: { ids: proposed },
                }),
              );
              setSaved({ rows: result.repositories, basis: repositories });
              changed(result.update ? "The new order is saved, and an update applies it." : "The order is unchanged.", result.update);
            }}
          />
          <EditRepositoryDialog
            teamId={teamId}
            instance={instance}
            repository={editing}
            onClose={() => setEditing(null)}
            onSaved={(update) =>
              changed(update ? "Saved. An update brings the new branch in." : "Saved.", update)
            }
          />
          <Dialog open={showing !== null} onOpenChange={(open) => !open && setShowing(null)}>
            <DialogContent className="sm:max-w-lg" showCloseButton={false}>
              {showing && (
                <>
                  <DialogHeader>
                    <DialogTitle>Deploy key and webhook of {showing.name}</DialogTitle>
                    <DialogDescription>
                      {showing.updateOnPush
                        ? "Zillsh clones with the key, and the webhook tells it about pushes."
                        : "Zillsh clones with the key. Update on push is off, so the webhook is ignored until it is on."}
                    </DialogDescription>
                  </DialogHeader>
                  <RepositoryAccess repository={showing} webhook />
                  <DialogFooter>
                    <DialogClose render={<Button type="button" variant="outline" />}>Close</DialogClose>
                  </DialogFooter>
                </>
              )}
            </DialogContent>
          </Dialog>
          <ConfirmDialog
            title={`Detach ${detaching?.name ?? ""}?`}
            description={`An update deletes it from ${instance.name}'s server and restarts Odoo. Its modules stay installed in the database: uninstall them in Odoo first.`}
            confirmLabel="Detach"
            destructive
            open={detaching !== null}
            onOpenChange={(open) => !open && setDetaching(null)}
            onConfirm={async () => {
              if (!detaching) return;
              const result = await orThrow(
                api.DELETE("/teams/{teamId}/instances/{instanceId}/repositories/{repositoryId}", {
                  params: { path: { teamId, instanceId: instance.id, repositoryId: detaching.id } },
                }),
              );
              changed(`${detaching.name} is detached.${result.update ? " An update removes it from the server." : ""}`, result.update);
            }}
          />
        </>
      )}
    </div>
  );
}

/** A repository's branch (locked for Enterprise, which follows the version) and Update on push. */
function EditRepositoryDialog({
  teamId,
  instance,
  repository,
  onClose,
  onSaved,
}: {
  teamId: string;
  instance: Instance;
  repository: Repository | null;
  onClose(): void;
  onSaved(update: Update | null): void;
}) {
  return (
    <Dialog open={repository !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg" showCloseButton={false}>
        {repository && (
          <EditForm key={repository.id} teamId={teamId} instance={instance} repository={repository} onClose={onClose} onSaved={onSaved} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function EditForm({
  teamId,
  instance,
  repository,
  onClose,
  onSaved,
}: {
  teamId: string;
  instance: Instance;
  repository: Repository;
  onClose(): void;
  onSaved(update: Update | null): void;
}) {
  const hydrated = useHydrated();
  const id = useId();
  const enterprise = repository.kind === "enterprise";
  const [branch, setBranch] = useState(repository.branch);
  const [updateOnPush, setUpdateOnPush] = useState(repository.updateOnPush);
  const [errors, setErrors] = useState<ReturnType<typeof fieldErrors<"branch" | "updateOnPush">>>();
  const [pending, startTransition] = useTransition();
  const branchChanged = !enterprise && branch.trim() !== repository.branch;

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrors(undefined);
    startTransition(async () => {
      try {
        const { data, error, response } = await api.PATCH(
          "/teams/{teamId}/instances/{instanceId}/repositories/{repositoryId}",
          {
            params: { path: { teamId, instanceId: instance.id, repositoryId: repository.id } },
            body: { ...(branchChanged ? { branch: branch.trim() } : {}), updateOnPush },
          },
        );
        if (!response.ok || !data) {
          setErrors(fieldErrors(error, ["branch", "updateOnPush"] as const));
          return;
        }
        onClose();
        onSaved(data.update);
      } catch {
        setErrors({ byField: {}, form: ["The dashboard cannot be reached. Try again."] });
      }
    });
  }

  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Edit {repository.name}</DialogTitle>
        <DialogDescription className="font-mono text-xs">{repository.url}</DialogDescription>
      </DialogHeader>
      <Field data-invalid={errors?.byField.branch ? true : undefined}>
        <FieldLabel htmlFor={`${id}-branch`}>Branch</FieldLabel>
        <Input
          id={`${id}-branch`}
          required
          autoComplete="off"
          spellCheck={false}
          className="font-mono"
          value={branch}
          readOnly={enterprise}
          onChange={(event) => setBranch(event.target.value)}
          aria-invalid={errors?.byField.branch ? true : undefined}
          aria-describedby={`${id}-branch-hint${errors?.byField.branch ? ` ${id}-branch-error` : ""}`}
        />
        <FieldDescription id={`${id}-branch-hint`}>
          {enterprise
            ? `Locked to the instance's Odoo version, ${instance.odooVersion}.`
            : "Changing it queues an update to the new branch's latest commit, which restarts Odoo."}
        </FieldDescription>
        {errors?.byField.branch && <FieldError id={`${id}-branch-error`}>{errors.byField.branch.join(" ")}</FieldError>}
      </Field>
      <Field orientation="horizontal">
        <Switch
          id={`${id}-push`}
          checked={updateOnPush}
          onCheckedChange={setUpdateOnPush}
          aria-describedby={`${id}-push-hint`}
        />
        <FieldContent>
          <FieldLabel htmlFor={`${id}-push`}>Update on push</FieldLabel>
          <FieldDescription id={`${id}-push-hint`}>
            A push to the branch updates the instance, through the webhook on the git host.
          </FieldDescription>
        </FieldContent>
      </Field>
      {errors && (errors.form.length > 0 || errors.byField.updateOnPush) && (
        <Alert variant="destructive">
          <AlertDescription>{[...errors.form, ...(errors.byField.updateOnPush ?? [])].join(" ")}</AlertDescription>
        </Alert>
      )}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />} disabled={pending}>
          Cancel
        </DialogClose>
        <Button type="submit" disabled={!hydrated || pending}>
          {pending ? "Saving…" : branchChanged ? "Save and update" : "Save"}
        </Button>
      </DialogFooter>
    </form>
  );
}
