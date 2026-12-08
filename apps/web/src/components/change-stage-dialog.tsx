"use client";

import { useRouter } from "next/navigation";
import { isValidElement, useId, useState, type FormEvent, type ReactElement, type ReactNode } from "react";
import { stageLabel, stages } from "@/components/stage";
import {
  AlertDialog,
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
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useApiCall } from "@/hooks/use-api-call";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";
import { settableStages, type Role, type Stage } from "@/lib/roles";

type Props = {
  teamId: string;
  projectId: string;
  branch: string;
  stage: Stage;
  role: Role;
  /** A label (an outline button) or an element; leave it out to open it with `open`. */
  trigger?: ReactNode;
  open?: boolean;
  onOpenChange?(open: boolean): void;
  /** Called with a sentence saying what changed, once the API took it. */
  onChanged?(message: string): void;
};

/**
 * Changes a branch's stage, among those `role` may give (T-025). Anything that
 * makes or unmakes production asks to type the branch's name first, as T-027
 * does. The same dialog for the instance's "⋯" menu and its Settings tab.
 */
export function ChangeStageDialog({ trigger, open, onOpenChange, ...props }: Props) {
  const hydrated = useHydrated();
  const [ownOpen, setOwnOpen] = useState(false);
  const isOpen = open ?? ownOpen;
  function setOpen(next: boolean) {
    setOwnOpen(next);
    onOpenChange?.(next);
  }

  return (
    <AlertDialog open={isOpen} onOpenChange={setOpen}>
      {trigger !== undefined &&
        (isValidElement(trigger) ? (
          <AlertDialogTrigger render={trigger as ReactElement} disabled={!hydrated} />
        ) : (
          <AlertDialogTrigger
            render={<Button variant="outline" className="h-9 self-start px-3.5 font-semibold" />}
            disabled={!hydrated}
          >
            {trigger}
          </AlertDialogTrigger>
        ))}
      <AlertDialogContent className="sm:max-w-md">
        {/* Mounted only while open, so every opening starts afresh. */}
        <StageForm {...props} close={() => setOpen(false)} />
      </AlertDialogContent>
    </AlertDialog>
  );
}

function StageForm({
  teamId,
  projectId,
  branch,
  stage,
  role,
  onChanged,
  close,
}: Omit<Props, "trigger" | "open" | "onOpenChange"> & { close(): void }) {
  const router = useRouter();
  const id = useId();
  const { pending, error, run } = useApiCall();
  const targets = stages.filter((target) => settableStages(role, stage).includes(target));
  const [target, setTarget] = useState<Stage | undefined>(targets[0]);
  const [typed, setTyped] = useState("");
  const careful = stage === "production" || target === "production";

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!target || (careful && typed !== branch)) return;
    run(
      () =>
        api.PATCH("/teams/{teamId}/projects/{projectId}/branches/{branch}", {
          params: { path: { teamId, projectId, branch } },
          body: { stage: target },
        }),
      () => {
        close();
        onChanged?.(`${branch} is now ${target}. It applies from its next build.`);
        router.refresh();
      },
    );
  }

  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-4">
      <AlertDialogHeader>
        <AlertDialogTitle>Change the stage of {branch}</AlertDialogTitle>
        <AlertDialogDescription>
          It is {stage} now. {target && consequences(target)}
        </AlertDialogDescription>
      </AlertDialogHeader>
      <Field>
        <FieldLabel htmlFor={`${id}-stage`}>Stage</FieldLabel>
        <NativeSelect
          id={`${id}-stage`}
          className="w-full"
          value={target}
          onChange={(event) => {
            setTarget(event.target.value as Stage);
            setTyped("");
          }}
        >
          {targets.map((option) => (
            <NativeSelectOption key={option} value={option}>
              {stageLabel(option)}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Field>
      {careful && (
        <Field>
          <FieldLabel htmlFor={`${id}-confirm`}>
            Type <span className="font-mono">{branch}</span> to confirm
          </FieldLabel>
          <Input
            id={`${id}-confirm`}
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
        <AlertDialogCancel type="button" disabled={pending}>
          Cancel
        </AlertDialogCancel>
        <Button
          type="submit"
          variant={stage === "production" ? "destructive" : "default"}
          disabled={pending || !target || (careful && typed !== branch)}
        >
          {pending ? "Saving…" : "Change stage"}
        </Button>
      </AlertDialogFooter>
    </form>
  );
}

/** What a build does to the database in `target` (domain-model.md, "What a stage means"). */
function consequences(target: Stage) {
  if (target === "production")
    return "From its next build as production, its database is kept and updated, never replaced, its mail is sent for real, and staging branches copy it.";
  if (target === "staging")
    return "From its next build as staging, its database is replaced by a neutralized copy of production's, and its mail is caught.";
  return "From its next build as development, its database is dropped and created fresh, with demo data, and its mail is caught.";
}
