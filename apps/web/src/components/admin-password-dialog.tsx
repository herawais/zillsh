"use client";

import { CopyField } from "@/components/copy-field";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";

/**
 * The admin login of an instance's new database, shown once: after New
 * instance, and after an Update now that creates the database again (a failed
 * creation retried). The API never returns the password again, so the dialog
 * says so. Continue, or Escape, goes on to what comes next.
 */
export function AdminPasswordDialog({
  instanceName,
  password,
  onContinue,
}: {
  instanceName: string;
  /** The password from the API's answer; null keeps the dialog closed. */
  password: string | null;
  onContinue(): void;
}) {
  return (
    <AlertDialog open={password !== null} onOpenChange={(open) => !open && onContinue()}>
      <AlertDialogContent className="sm:max-w-md">
        <AlertDialogHeader>
          <AlertDialogTitle>Admin login for {instanceName}</AlertDialogTitle>
          <AlertDialogDescription>
            Log in to Odoo as admin with this password once its database is ready. This is the only time it is shown:
            Zillsh doesn&apos;t keep it, so copy it now.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="grid gap-4">
          <CopyField label="Login" value="admin" />
          <CopyField label="Password" value={password ?? ""} />
        </div>
        <AlertDialogFooter>
          <Button type="button" onClick={onContinue}>
            Continue
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
