"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useApiCall } from "@/hooks/use-api-call";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";

/** For owners: rename the team, or delete it after typing its name. */
export function TeamSettings({ team }: { team: { id: string; name: string } }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const rename = useApiCall();
  const remove = useApiCall();
  const [confirmation, setConfirmation] = useState("");
  const id = useId();
  const params = { path: { teamId: team.id } };

  function onRename(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get("name"));
    rename.run(
      () => api.PATCH("/teams/{teamId}", { params, body: { name } }),
      () => router.refresh(),
    );
  }

  function onDelete(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    remove.run(
      () => api.DELETE("/teams/{teamId}", { params }),
      () => {
        router.replace("/");
        router.refresh();
      },
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Name</h2>
          </CardTitle>
        </CardHeader>
        <CardContent>
          <form method="post" onSubmit={onRename}>
            <FieldGroup>
              {rename.error && (
                <Alert variant="destructive">
                  <AlertDescription>{rename.error}</AlertDescription>
                </Alert>
              )}
              <Field>
                <FieldLabel htmlFor={`${id}-name`}>Team name</FieldLabel>
                <Input
                  id={`${id}-name`}
                  name="name"
                  defaultValue={team.name}
                  required
                  maxLength={64}
                />
              </Field>
              <Button type="submit" className="w-fit" disabled={!hydrated || rename.pending}>
                {rename.pending ? "Saving…" : "Rename team"}
              </Button>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Delete team</h2>
          </CardTitle>
          <CardDescription>
            Deletes the team with its memberships and invites. A team that still has servers or
            projects cannot be deleted.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form method="post" onSubmit={onDelete}>
            <FieldGroup>
              {remove.error && (
                <Alert variant="destructive">
                  <AlertDescription>{remove.error}</AlertDescription>
                </Alert>
              )}
              <Field>
                <FieldLabel htmlFor={`${id}-confirm`}>Type “{team.name}” to confirm</FieldLabel>
                <Input
                  id={`${id}-confirm`}
                  autoComplete="off"
                  value={confirmation}
                  onChange={(event) => setConfirmation(event.target.value)}
                />
              </Field>
              <Button
                type="submit"
                variant="destructive"
                className="w-fit"
                disabled={!hydrated || remove.pending || confirmation !== team.name}
              >
                {remove.pending ? "Deleting…" : "Delete team"}
              </Button>
            </FieldGroup>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
