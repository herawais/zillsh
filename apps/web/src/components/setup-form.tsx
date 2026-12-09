"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { NewAccountFields, readNewAccount } from "@/components/new-account-fields";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldGroup } from "@/components/ui/field";
import { useApiCall } from "@/hooks/use-api-call";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";

export function SetupForm() {
  const router = useRouter();
  const hydrated = useHydrated();
  const { pending, error, run } = useApiCall();
  const [mismatch, setMismatch] = useState(false);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { account, matches } = readNewAccount(new FormData(event.currentTarget));
    setMismatch(!matches);
    if (matches) run(() => api.POST("/setup", { body: account }), () => router.replace("/"));
  }

  return (
    <Card className="mx-auto w-full max-w-sm">
      <CardHeader>
        <CardTitle className="text-xl font-bold tracking-tight">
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
            <NewAccountFields mismatch={mismatch} />
            <Button type="submit" disabled={!hydrated || pending}>
              {pending ? "Creating account…" : "Create account"}
            </Button>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  );
}
