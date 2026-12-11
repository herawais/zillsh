"use client";

import { useRouter } from "next/navigation";
import { Fragment, useId, useState, type FormEvent } from "react";
import { NewAccountFields, readNewAccount } from "@/components/new-account-fields";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FieldGroup } from "@/components/ui/field";
import { useApiCall } from "@/hooks/use-api-call";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";

// How to get a new setup link (decision 0002). With Docker, the API's CLI in its
// container. Without Docker (decision 0005), running the installer again, which
// prints a fresh link while no account exists (T-073). The installer is install.sh
// at the root of the repository its --repo flag defaults to (T-051).
const RUN_INSTALLER = "curl -fsSL https://raw.githubusercontent.com/herawais/zillsh/main/install.sh | sudo bash";
const NEW_LINK = "sudo docker compose -f /opt/zillsh/compose.prod.yml exec api node dist/cli.js setup-token";

/**
 * The first account, created from the installer's one-time link. The form shows
 * only for a token the API accepts (`tokenValid`). Otherwise, and when the API
 * refuses the token on submit, a card explains how to get a new link.
 */
export function Setup({ token, tokenValid }: { token?: string; tokenValid: boolean }) {
  const [refused, setRefused] = useState(false);
  if (!token || !tokenValid || refused) return <SetupLinkNotValid hasToken={Boolean(token)} />;
  return <SetupForm token={token} onRefused={() => setRefused(true)} />;
}

function SetupForm({ token, onRefused }: { token: string; onRefused: () => void }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const { pending, error, run } = useApiCall();
  const [mismatch, setMismatch] = useState(false);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { account, matches } = readNewAccount(new FormData(event.currentTarget));
    setMismatch(!matches);
    if (!matches) return;
    run(
      async () => {
        const result = await api.POST("/setup", { body: { ...account, token } });
        if (result.response.status === 403) onRefused(); // used or expired since the page opened
        return result;
      },
      () => router.replace("/"),
    );
  }

  return (
    <Card className="mx-auto w-full max-w-sm">
      <CardHeader>
        <CardTitle className="text-xl font-bold tracking-tight">
          <h1>Set up Zillsh</h1>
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

function SetupLinkNotValid({ hasToken }: { hasToken: boolean }) {
  const id = useId();
  return (
    <Card className="w-full">
      <CardHeader>
        <CardTitle className="text-xl font-bold tracking-tight">
          <h1>{hasToken ? "This setup link is invalid or has expired" : "Open the setup link the installer printed"}</h1>
        </CardTitle>
        <CardDescription>
          {hasToken
            ? "A setup link works once, for 24 hours, and each new link replaces the one before it."
            : "The first account is created from a one-time link, which the installer printed when it finished."}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <p>To get a new link, on the server Zillsh runs on:</p>
        <section aria-labelledby={`${id}-docker`} className="flex flex-col gap-2">
          <h2 id={`${id}-docker`} className="font-semibold">
            With Docker
          </h2>
          <p>Run this command:</p>
          <CodeBlock>{NEW_LINK}</CodeBlock>
        </section>
        <section aria-labelledby={`${id}-native`} className="flex flex-col gap-2">
          <h2 id={`${id}-native`} className="font-semibold">
            Without Docker
          </h2>
          <p>Run the installer again: it prints a fresh link.</p>
          <CodeBlock>{RUN_INSTALLER}</CodeBlock>
        </section>
      </CardContent>
    </Card>
  );
}

/** A command to copy. A long one may also break after a slash, as a URL does. */
function CodeBlock({ children }: { children: string }) {
  return (
    <pre className="rounded-lg bg-muted p-3 font-mono text-xs whitespace-pre-wrap wrap-break-word">
      <code>
        {children.split(/(?<=\/)(?!\/)/).map((part, i) => (
          <Fragment key={i}>
            {i > 0 && <wbr />}
            {part}
          </Fragment>
        ))}
      </code>
    </pre>
  );
}
