"use client";

import { Ellipsis } from "lucide-react";
import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { stageLabel, stages } from "@/components/stage";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useApiCall } from "@/hooks/use-api-call";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";
import { canRemoveBranch, settableStages, type Role, type Stage } from "@/lib/roles";

type Action = { kind: "stage"; stage: Stage } | { kind: "remove" };

/**
 * A branch's stage changes and removal, as far as `role` allows. Anything that
 * makes, unmakes or removes production asks to type the branch's name first;
 * removing another branch asks once.
 */
export function BranchMenu({
  teamId,
  projectId,
  branch,
  stage,
  role,
  production,
}: {
  teamId: string;
  projectId: string;
  branch: string;
  stage: Stage;
  role: Role;
  /** The project's production branch, if it has one. */
  production: string | null;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const id = useId();
  const { pending, error, run } = useApiCall();
  const [confirming, setConfirming] = useState<Action | null>(null);
  const [typed, setTyped] = useState("");
  const [done, setDone] = useState<string>();

  const targets = stages.filter((target) => settableStages(role, stage).includes(target));
  const removable = canRemoveBranch(role, stage);
  if (targets.length === 0 && !removable) return null;

  const path = { teamId, projectId, branch };
  const careful = (action: Action) =>
    stage === "production" || (action.kind === "stage" && action.stage === "production");

  function apply(action: Action) {
    setDone(undefined);
    const then = (message: string) => () => {
      setConfirming(null);
      setDone(message);
      router.refresh();
    };
    if (action.kind === "stage")
      run(
        () =>
          api.PATCH("/teams/{teamId}/projects/{projectId}/branches/{branch}", {
            params: { path },
            body: { stage: action.stage },
          }),
        then(`${branch} is now ${action.stage}. It applies from its next build.`),
      );
    else
      run(
        () => api.DELETE("/teams/{teamId}/projects/{projectId}/branches/{branch}", { params: { path } }),
        then(`${branch} is being removed.`),
      );
  }

  function choose(action: Action) {
    if (action.kind === "stage" && !careful(action)) return apply(action);
    setTyped("");
    setConfirming(action);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (confirming && (!careful(confirming) || typed === branch)) apply(confirming);
  }

  const verb = !confirming
    ? ""
    : confirming.kind === "remove"
      ? "Remove branch"
      : `Make ${confirming.stage}`;

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={<Button variant="ghost" size="icon-sm" className="ml-2" />}
          disabled={!hydrated || pending}
          aria-label={`Actions for ${branch}`}
        >
          <Ellipsis />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-auto">
          {targets.length > 0 && (
            <DropdownMenuGroup>
              <DropdownMenuLabel>Stage, from the next build</DropdownMenuLabel>
              {targets.map((target) => {
                const taken = target === "production" && production !== null && production !== branch;
                return (
                  <DropdownMenuItem
                    key={target}
                    disabled={taken}
                    onClick={() => choose({ kind: "stage", stage: target })}
                  >
                    Make {target}
                    {taken && <span className="text-muted-foreground"> ({production} already is)</span>}
                  </DropdownMenuItem>
                );
              })}
            </DropdownMenuGroup>
          )}
          {targets.length > 0 && removable && <DropdownMenuSeparator />}
          {removable && (
            <DropdownMenuItem variant="destructive" onClick={() => choose({ kind: "remove" })}>
              Remove branch
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      {done && (
        <p role="status" className="mt-1 text-sm whitespace-normal text-muted-foreground">
          {done}
        </p>
      )}
      {error && !confirming && (
        <p role="alert" className="mt-1 text-sm whitespace-normal text-destructive">
          {error}
        </p>
      )}

      <AlertDialog open={confirming !== null} onOpenChange={(open) => !open && setConfirming(null)}>
        <AlertDialogContent>
          <form method="post" onSubmit={onSubmit} className="grid gap-4">
            <AlertDialogHeader>
              <AlertDialogTitle>
                {confirming?.kind === "remove"
                  ? `Remove ${branch}?`
                  : `Make ${branch} ${confirming ? stageLabel(confirming.stage).toLowerCase() : ""}?`}
              </AlertDialogTitle>
              <AlertDialogDescription>{confirming && consequences(stage, confirming)}</AlertDialogDescription>
            </AlertDialogHeader>
            {confirming && careful(confirming) && (
              <Field>
                <FieldLabel htmlFor={`${id}-confirm`}>
                  Type <span className="font-mono">{branch}</span> to confirm
                </FieldLabel>
                <Input
                  id={`${id}-confirm`}
                  name="confirm"
                  autoComplete="off"
                  spellCheck={false}
                  value={typed}
                  onChange={(event) => setTyped(event.target.value)}
                />
              </Field>
            )}
            {error && (
              <p role="alert" className="text-sm text-destructive">
                {error}
              </p>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel type="button">Cancel</AlertDialogCancel>
              <AlertDialogAction
                type="submit"
                variant={confirming?.kind === "remove" || stage === "production" ? "destructive" : "default"}
                disabled={pending || (confirming !== null && careful(confirming) && typed !== branch)}
              >
                {pending ? "Saving…" : verb}
              </AlertDialogAction>
            </AlertDialogFooter>
          </form>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** What the change does, in a sentence or two, for the confirmation. */
function consequences(stage: Stage, action: Action) {
  if (action.kind === "remove")
    return stage === "production"
      ? "This removes the production instance from its server, with its database and files. It cannot be undone."
      : "This removes the branch's instance from its server, with its database and files.";
  if (action.stage === "production")
    return "From its next build, its database is kept and updated, never replaced, its mail is sent for real, and staging branches copy it.";
  return "From its next build, its database is no longer kept: the build replaces it, and production's data in this instance is lost. Its mail is caught.";
}
