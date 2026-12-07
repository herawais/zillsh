"use client";

import { useRouter } from "next/navigation";
import { useId, type FormEvent } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useApiCall } from "@/hooks/use-api-call";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";

export function CreateTeamForm({ title, description }: { title: string; description: string }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const { pending, error, run } = useApiCall();
  const id = useId();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get("name"));
    run(
      () => api.POST("/teams", { body: { name } }),
      (team) => {
        router.push(`/teams/${team.id}`);
        router.refresh(); // the team switcher lists the new team
      },
    );
  }

  return (
    <Card className="max-w-md">
      <CardHeader>
        <CardTitle>
          <h1>{title}</h1>
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent>
        <form method="post" onSubmit={onSubmit}>
          <FieldGroup>
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <Field>
              <FieldLabel htmlFor={`${id}-name`}>Team name</FieldLabel>
              <Input id={`${id}-name`} name="name" required maxLength={64} />
            </Field>
            <Button type="submit" disabled={!hydrated || pending}>
              {pending ? "Creating team…" : "Create team"}
            </Button>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  );
}
