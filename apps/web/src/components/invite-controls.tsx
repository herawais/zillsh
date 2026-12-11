"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { CopyField } from "@/components/copy-field";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useApiCall } from "@/hooks/use-api-call";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";
import { withArticle, type Role } from "@/lib/roles";
import { formatDate } from "@/lib/utils";

/** Creates an invite link and shows it once, since the API never returns its token again. */
export function CreateInvite({ teamId, roles }: { teamId: string; roles: Role[] }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const { pending, error, run } = useApiCall();
  const [created, setCreated] = useState<{ link: string; role: Role; expiresAt: string }>();
  const id = useId();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const role = new FormData(event.currentTarget).get("role") as Role;
    run(
      () => api.POST("/teams/{teamId}/invites", { params: { path: { teamId } }, body: { role } }),
      (invite) => {
        const link = `${window.location.origin}/invite/${invite.token}`;
        setCreated({ link, role: invite.role, expiresAt: invite.expiresAt });
        router.refresh(); // lists it among the pending invites
      },
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <form method="post" onSubmit={onSubmit} className="flex flex-wrap items-end gap-2">
        <Field className="w-auto">
          <FieldLabel htmlFor={`${id}-role`}>Role</FieldLabel>
          {/* 28px, in line with the button beside it. */}
          <NativeSelect id={`${id}-role`} name="role" defaultValue="developer" size="sm">
            {roles.map((role) => (
              <NativeSelectOption key={role} value={role}>
                {role}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        <Button type="submit" disabled={!hydrated || pending}>
          {pending ? "Creating link…" : "Create invite link"}
        </Button>
      </form>
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {created && (
        <Alert>
          <AlertTitle>Invite link for {withArticle(created.role)}</AlertTitle>
          <AlertDescription className="space-y-2">
            <p>
              Copy it now: it is shown only once. It works once and expires on{" "}
              {formatDate(created.expiresAt)}.
            </p>
            <CopyField key={created.link} label="Invite link" value={created.link} />
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}
