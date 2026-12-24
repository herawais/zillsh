"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";
import { apiErrorMessage } from "@/lib/api/error-message";

export function LoginForm() {
  const router = useRouter();
  const hydrated = useHydrated();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<{ title: string; message: string }>();
  const id = useId();

  async function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setPending(true);
    setError(undefined);
    try {
      const { error, response } = await api.POST("/auth/login", {
        body: { email: String(form.get("email")), password: String(form.get("password")) },
      });
      if (response.ok) return router.replace(nextPath()); // stays pending while it navigates
      setError({
        title: response.status === 429 ? "Too many failed attempts" : "Could not log in",
        message: apiErrorMessage(error),
      });
    } catch {
      setError({ title: "Could not log in", message: "The dashboard cannot be reached. Try again." });
    }
    setPending(false);
  }

  return (
    <Card className="mx-auto w-full max-w-sm">
      <CardHeader>
        <CardTitle className="text-title">
          <h1>Log in to Zillsh</h1>
        </CardTitle>
      </CardHeader>
      <CardContent>
        {/* POST, so that even a native submit never puts the password in the URL. */}
        <form method="post" onSubmit={onSubmit}>
          <FieldGroup>
            {error && (
              <Alert variant="destructive">
                <AlertTitle>{error.title}</AlertTitle>
                <AlertDescription>{error.message}</AlertDescription>
              </Alert>
            )}
            <Field>
              <FieldLabel htmlFor={`${id}-email`}>Email</FieldLabel>
              <Input id={`${id}-email`} name="email" type="email" autoComplete="username" required />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-password`}>Password</FieldLabel>
              <Input
                id={`${id}-password`}
                name="password"
                type="password"
                autoComplete="current-password"
                required
              />
            </Field>
            <Button type="submit" disabled={!hydrated || pending}>
              {pending ? "Logging in…" : "Log in"}
            </Button>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  );
}

// The page to return to, from ?next=. Only a path on this dashboard, never another site:
// decided on the address as the browser itself parses it, not on its text.
function nextPath() {
  const { origin } = window.location;
  const next = new URLSearchParams(window.location.search).get("next") ?? "/";
  if (!next.startsWith("/")) return "/";
  try {
    const url = new URL(next, origin);
    const path = url.pathname + url.search + url.hash;
    // The path is parsed once more when it is opened: that reading must be this dashboard's too.
    return url.origin === origin && new URL(path, origin).origin === origin ? path : "/";
  } catch {
    return "/";
  }
}
