"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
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
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useApiCall } from "@/hooks/use-api-call";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";

/** Queues a build of a branch's head and opens its log; `onQueued` runs first. */
export function useDeploy(teamId: string, projectId: string, onQueued?: () => void) {
  const router = useRouter();
  const { pending, error, run } = useApiCall();
  function deploy(branch: string) {
    run(
      () =>
        api.POST("/teams/{teamId}/projects/{projectId}/branches/{branch}/builds", {
          params: { path: { teamId, projectId, branch } },
        }),
      (build) => {
        onQueued?.();
        router.push(`/teams/${teamId}/projects/${projectId}/builds/${build.id}`);
      },
    );
  }
  return { pending, error, deploy };
}

/**
 * The project header's "Deploy a branch": a branch by name, also one Zillsh has
 * not seen yet. Its footer reads like a form's: Cancel, then Deploy.
 */
export function DeployBranchDialog({
  teamId,
  projectId,
  branches,
  open,
  onOpenChange,
}: {
  teamId: string;
  projectId: string;
  /** The project's branches, offered as suggestions. */
  branches: string[];
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const hydrated = useHydrated();
  const id = useId();
  const [branch, setBranch] = useState("");
  // The dialog lives in the project's layout, which stays while the build's page opens.
  const { pending, error, deploy } = useDeploy(teamId, projectId, () => {
    setBranch("");
    onOpenChange(false);
  });

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (branch.trim()) deploy(branch.trim());
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (pending) return;
        if (!next) setBranch("");
        onOpenChange(next);
      }}
    >
      <DialogContent className="sm:max-w-md" showCloseButton={false}>
        <form method="post" onSubmit={onSubmit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Deploy a branch</DialogTitle>
            <DialogDescription>
              Zillsh builds the branch&apos;s latest commit and opens its log. A branch it has not seen yet gets an
              instance of its own, in development.
            </DialogDescription>
          </DialogHeader>
          <Field>
            <FieldLabel htmlFor={`${id}-branch`}>Branch</FieldLabel>
            <Input
              id={`${id}-branch`}
              name="branch"
              required
              placeholder="main"
              autoComplete="off"
              spellCheck={false}
              list={`${id}-branches`}
              value={branch}
              onChange={(event) => setBranch(event.target.value)}
            />
            <datalist id={`${id}-branches`}>
              {branches.map((name) => (
                <option key={name} value={name} />
              ))}
            </datalist>
          </Field>
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />} disabled={pending}>
              Cancel
            </DialogClose>
            <Button type="submit" disabled={!hydrated || pending || !branch.trim()}>
              {pending ? "Deploying…" : "Deploy"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
