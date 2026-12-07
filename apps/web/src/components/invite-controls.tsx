"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState, type FormEvent } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useApiCall } from "@/hooks/use-api-call";
import { useHydrated } from "@/hooks/use-hydrated";
import { api, inTeam } from "@/lib/api/client";
import { withArticle, type Role } from "@/lib/roles";
import { formatDate } from "@/lib/utils";

/** Creates an invite link and shows it once, since the API never returns its token again. */
export function CreateInvite({ teamId, roles }: { teamId: string; roles: Role[] }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const { pending, error, run } = useApiCall();
  const [created, setCreated] = useState<{ link: string; role: Role; expiresAt: string }>();
  const [copied, setCopied] = useState(false);
  const linkInput = useRef<HTMLInputElement>(null);
  const id = useId();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const role = new FormData(event.currentTarget).get("role") as Role;
    run(
      () => api.POST("/teams/{teamId}/invites", inTeam(teamId, { body: { role } })),
      (invite) => {
        const link = `${window.location.origin}/invite/${invite.token}`;
        setCreated({ link, role: invite.role, expiresAt: invite.expiresAt });
        setCopied(false);
        router.refresh(); // lists it among the pending invites
      },
    );
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(created!.link);
      setCopied(true);
    } catch {
      linkInput.current?.select(); // no clipboard outside HTTPS: leave it selected to copy by hand
    }
  }

  return (
    <div className="space-y-4">
      <form method="post" onSubmit={onSubmit} className="flex flex-wrap items-end gap-2">
        <Field className="w-auto">
          <FieldLabel htmlFor={`${id}-role`}>Role</FieldLabel>
          <NativeSelect id={`${id}-role`} name="role" defaultValue="developer">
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
            <div className="flex gap-2">
              <Input
                ref={linkInput}
                readOnly
                value={created.link}
                aria-label="Invite link"
                onFocus={(event) => event.target.select()}
              />
              <Button type="button" variant="outline" onClick={copy}>
                {copied ? "Copied" : "Copy link"}
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )}
    </div>
  );
}

export function RevokeInvite({ teamId, inviteId, label }: { teamId: string; inviteId: string; label: string }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const { pending, error, run } = useApiCall();

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        aria-label={label}
        disabled={!hydrated || pending}
        onClick={() =>
          run(
            () =>
              api.DELETE(
                "/teams/{teamId}/invites/{inviteId}",
                inTeam(teamId, { params: { path: { inviteId } } }),
              ),
            () => router.refresh(),
          )
        }
      >
        Revoke
      </Button>
      {error && (
        <p role="alert" className="mt-1 text-sm whitespace-normal text-destructive">
          {error}
        </p>
      )}
    </>
  );
}
