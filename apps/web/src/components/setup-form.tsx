"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";
import { apiErrorMessage } from "@/lib/api/error-message";

export function SetupForm() {
  const router = useRouter();
  const hydrated = useHydrated();
  const [pending, setPending] = useState(false);
  const [mismatch, setMismatch] = useState(false);
  const [error, setError] = useState<string>();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const password = String(form.get("password"));
    const matches = password === form.get("confirm");
    setMismatch(!matches);
    if (!matches) return;

    setPending(true);
    setError(undefined);
    try {
      const { error, response } = await api.POST("/setup", {
        body: { name: String(form.get("name")), email: String(form.get("email")), password },
      });
      if (response.ok) return router.replace("/"); // stays pending while it navigates
      setError(apiErrorMessage(error));
    } catch {
      setError("The dashboard cannot be reached. Try again.");
    }
    setPending(false);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h1>Set up Zill</h1>
        </CardTitle>
        <CardDescription>Create the first account. You can invite others later.</CardDescription>
      </CardHeader>
      <CardContent>
        {/* POST, so that even a native submit never puts the password in the URL. */}
        <form method="post" onSubmit={onSubmit}>
          <FieldGroup>
            {error && (
              <Alert variant="destructive">
                <AlertTitle>Could not create the account</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <Field>
              <FieldLabel htmlFor="name">Name</FieldLabel>
              <Input id="name" name="name" autoComplete="name" required maxLength={100} />
            </Field>
            <Field>
              <FieldLabel htmlFor="email">Email</FieldLabel>
              <Input id="email" name="email" type="email" autoComplete="email" required />
            </Field>
            <Field>
              <FieldLabel htmlFor="password">Password</FieldLabel>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete="new-password"
                required
                minLength={12}
                aria-describedby="password-hint"
              />
              <FieldDescription id="password-hint">At least 12 characters.</FieldDescription>
            </Field>
            <Field data-invalid={mismatch || undefined}>
              <FieldLabel htmlFor="confirm">Confirm password</FieldLabel>
              <Input
                id="confirm"
                name="confirm"
                type="password"
                autoComplete="new-password"
                required
                aria-invalid={mismatch || undefined}
                aria-describedby={mismatch ? "confirm-error" : undefined}
              />
              {mismatch && <FieldError id="confirm-error">The passwords do not match.</FieldError>}
            </Field>
            <Button type="submit" disabled={!hydrated || pending}>
              {pending ? "Creating account…" : "Create account"}
            </Button>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  );
}
