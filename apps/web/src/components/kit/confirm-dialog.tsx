"use client";

import { isValidElement, useId, useState, type ReactElement, type ReactNode } from "react";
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
import { useHydrated } from "@/hooks/use-hydrated";

export type ConfirmDialogProps = {
  title: string;
  description: ReactNode;
  confirmLabel: string;
  /** Makes the confirming button red. */
  destructive?: boolean;
  /** When set, confirming is disabled until exactly this is typed. */
  typeToConfirm?: string;
  /**
   * Runs on confirm. The dialog closes when it resolves; when it throws, the
   * dialog stays open and shows the error's message.
   */
  onConfirm(): Promise<void> | void;
  /**
   * What opens the dialog: a label (a button styled for the dialog, red-outlined
   * when destructive) or an element. Leave it out and pass `open` and
   * `onOpenChange` to open the dialog from elsewhere, such as a "⋯" menu item.
   */
  trigger?: ReactNode;
  open?: boolean;
  onOpenChange?(open: boolean): void;
};

/**
 * Asks before something that cannot be undone. Its footer reads like a form's:
 * Cancel, then the confirming action on the right.
 */
export function ConfirmDialog({
  title,
  description,
  confirmLabel,
  destructive = false,
  typeToConfirm,
  onConfirm,
  trigger,
  open,
  onOpenChange,
}: ConfirmDialogProps) {
  const hydrated = useHydrated();
  const id = useId();
  const [ownOpen, setOwnOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();

  function setOpen(next: boolean) {
    if (!next) {
      setTyped("");
      setError(undefined);
    }
    setOwnOpen(next);
    onOpenChange?.(next);
  }

  async function confirm() {
    setPending(true);
    setError(undefined);
    try {
      await onConfirm();
      setOpen(false);
    } catch (thrown) {
      setError(thrown instanceof Error ? thrown.message : String(thrown));
    } finally {
      setPending(false);
    }
  }

  const matches = typeToConfirm === undefined || typed === typeToConfirm;

  return (
    <AlertDialog open={open ?? ownOpen} onOpenChange={(next) => !pending && setOpen(next)}>
      {trigger !== undefined &&
        (isValidElement(trigger) ? (
          <AlertDialogTrigger render={trigger as ReactElement} disabled={!hydrated} />
        ) : (
          <AlertDialogTrigger
            render={
              <Button
                variant={destructive ? "destructive-outline" : "outline"}
                className="h-9 px-3.5 font-semibold"
              />
            }
            disabled={!hydrated}
          >
            {trigger}
          </AlertDialogTrigger>
        ))}
      <AlertDialogContent className="sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {typeToConfirm !== undefined && (
          <Field>
            <FieldLabel htmlFor={`${id}-typed`}>Type {typeToConfirm} to confirm</FieldLabel>
            <Input
              id={`${id}-typed`}
              autoComplete="off"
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
          <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
          <Button
            type="button"
            variant={destructive ? "destructive" : "default"}
            disabled={!matches || pending}
            onClick={confirm}
          >
            {confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
