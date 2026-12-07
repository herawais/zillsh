"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { ConnectServer, InstallKey } from "@/components/connect-server";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useApiCall } from "@/hooks/use-api-call";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";

/** Adding a server, step by step; the last step opens the server's page. */
export function AddServer({ teamId }: { teamId: string }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const id = useId();
  const { pending, error, run } = useApiCall();
  const [server, setServer] = useState<components["schemas"]["ServerDto"]>();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = {
      name: String(form.get("name")),
      host: String(form.get("host")),
      port: Number(form.get("port")),
      user: String(form.get("user")),
    };
    run(() => api.POST("/teams/{teamId}/servers", { params: { path: { teamId } }, body }), setServer);
  }

  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">Add server</h1>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>The server</h2>
          </CardTitle>
          <CardDescription>An Ubuntu server that Zill reaches over SSH.</CardDescription>
        </CardHeader>
        <CardContent>
          {server ? (
            <p className="text-sm">
              {server.name}:{" "}
              <span className="font-mono">
                {server.user}@{server.host}:{server.port}
              </span>
            </p>
          ) : (
            <form method="post" onSubmit={onSubmit}>
              <FieldGroup>
                {error && (
                  <Alert variant="destructive">
                    <AlertDescription>{error}</AlertDescription>
                  </Alert>
                )}
                <Field>
                  <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
                  <Input id={`${id}-name`} name="name" required maxLength={64} />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${id}-host`}>Host</FieldLabel>
                  <Input id={`${id}-host`} name="host" required maxLength={253} aria-describedby={`${id}-host-hint`} />
                  <FieldDescription id={`${id}-host-hint`}>A host name or IP address.</FieldDescription>
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${id}-port`}>SSH port</FieldLabel>
                  <Input id={`${id}-port`} name="port" type="number" min={1} max={65535} defaultValue={22} required />
                </Field>
                <Field>
                  <FieldLabel htmlFor={`${id}-user`}>SSH user</FieldLabel>
                  <Input id={`${id}-user`} name="user" required maxLength={32} aria-describedby={`${id}-user-hint`} />
                  <FieldDescription id={`${id}-user-hint`}>
                    The user Zill logs in as: root, or a user with sudo without a password.
                  </FieldDescription>
                </Field>
                <Button type="submit" className="w-fit" disabled={!hydrated || pending}>
                  {pending ? "Adding…" : "Add server"}
                </Button>
              </FieldGroup>
            </form>
          )}
        </CardContent>
      </Card>

      {server && (
        <>
          <Card>
            <CardHeader>
              <CardTitle>
                <h2>Install Zill&apos;s key</h2>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <InstallKey server={server} />
            </CardContent>
          </Card>
          <ConnectServer
            teamId={teamId}
            server={server}
            onBootstrapped={() => router.push(`/teams/${teamId}/servers/${server.id}`)}
          />
        </>
      )}
    </div>
  );
}
