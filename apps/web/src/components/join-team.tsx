"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { NewAccountFields, readNewAccount } from "@/components/new-account-fields";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldGroup } from "@/components/ui/field";
import { useApiCall } from "@/hooks/use-api-call";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";
import { withArticle, type Role } from "@/lib/roles";

/**
 * Accepts an invite: in one click when logged in, or by creating an account.
 * `expires` comes formatted from the server, so both render the same date.
 */
export function JoinTeam({
  token,
  teamName,
  role,
  expires,
  userName,
}: {
  token: string;
  teamName: string;
  role: Role;
  expires: string;
  userName?: string;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const { pending, error, run } = useApiCall();
  const [mismatch, setMismatch] = useState(false);

  function join(body: components["schemas"]["AcceptInviteDto"]) {
    run(
      () => api.POST("/invites/{token}/accept", { params: { path: { token } }, body }),
      (team) => {
        router.replace(`/teams/${team.id}`);
        router.refresh();
      },
    );
  }

  function onCreateAccount(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { account, matches } = readNewAccount(new FormData(event.currentTarget));
    setMismatch(!matches);
    if (matches) join(account);
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-xl font-bold tracking-tight">
          <h1>Join {teamName}</h1>
        </CardTitle>
        <CardDescription>
          You are invited as {withArticle(role)}. The link expires on {expires}.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {userName ? (
          <>
            <p className="text-sm">You are logged in as {userName}.</p>
            <Button className="w-full" disabled={!hydrated || pending} onClick={() => join({})}>
              {pending ? "Joining…" : "Join"}
            </Button>
          </>
        ) : (
          // POST, so that even a native submit never puts the password in the URL.
          <form method="post" onSubmit={onCreateAccount}>
            <FieldGroup>
              <NewAccountFields mismatch={mismatch} />
              <Button type="submit" disabled={!hydrated || pending}>
                {pending ? "Joining…" : "Create account and join"}
              </Button>
              <p className="text-sm text-muted-foreground">
                Already have an account?{" "}
                <Link
                  href={`/login?next=${encodeURIComponent(`/invite/${token}`)}`}
                  className="text-foreground underline underline-offset-4"
                >
                  Log in
                </Link>{" "}
                and you come back here to join.
              </p>
            </FieldGroup>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
