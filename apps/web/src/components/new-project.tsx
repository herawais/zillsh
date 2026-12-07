"use client";

import Link from "next/link";
import { useId, useState, type FormEvent } from "react";
import { CopyField } from "@/components/copy-field";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useApiCall } from "@/hooks/use-api-call";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";

type Created = components["schemas"]["CreatedProjectDto"];
type OdooVersion = components["schemas"]["NewProjectDto"]["odooVersion"];

const odooVersions: OdooVersion[] = ["19.0", "18.0", "17.0", "16.0"];

/** Creates a project, then shows once what to add to the repository. */
export function NewProject({
  teamId,
  servers,
  hasBaseDomain,
}: {
  teamId: string;
  servers: { id: string; name: string; status: string }[];
  hasBaseDomain: boolean;
}) {
  const hydrated = useHydrated();
  const id = useId();
  const { pending, error, run } = useApiCall();
  const [created, setCreated] = useState<Created>();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = {
      name: String(form.get("name")),
      gitUrl: String(form.get("gitUrl")),
      odooVersion: form.get("odooVersion") as OdooVersion,
      serverId: String(form.get("serverId")),
    };
    run(() => api.POST("/teams/{teamId}/projects", { params: { path: { teamId } }, body }), setCreated);
  }

  if (created) return <Connect teamId={teamId} project={created} hasBaseDomain={hasBaseDomain} />;

  return (
    <Card className="max-w-2xl">
      <CardHeader>
        <CardTitle>
          <h1>New project</h1>
        </CardTitle>
        <CardDescription>A repository of Odoo addons. Each branch gets its own instance.</CardDescription>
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
              <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
              <Input id={`${id}-name`} name="name" required maxLength={64} />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-git`}>Git URL</FieldLabel>
              <Input
                id={`${id}-git`}
                name="gitUrl"
                required
                placeholder="git@github.com:acme/addons.git"
                aria-describedby={`${id}-git-hint`}
              />
              <FieldDescription id={`${id}-git-hint`}>
                An SSH URL uses the deploy key Zill shows next. An HTTPS URL works for public
                repositories.
              </FieldDescription>
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-odoo`}>Odoo version</FieldLabel>
              <NativeSelect id={`${id}-odoo`} name="odooVersion" defaultValue="19.0">
                {odooVersions.map((version) => (
                  <NativeSelectOption key={version} value={version}>
                    {version}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-server`}>Server</FieldLabel>
              <NativeSelect id={`${id}-server`} name="serverId" required aria-describedby={`${id}-server-hint`}>
                {servers.map((server) => (
                  <NativeSelectOption key={server.id} value={server.id}>
                    {server.name} ({server.status})
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <FieldDescription id={`${id}-server-hint`}>Where its instances run.</FieldDescription>
            </Field>
            <Button type="submit" className="w-fit" disabled={!hydrated || pending}>
              {pending ? "Creating…" : "Create project"}
            </Button>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  );
}

function Connect({
  teamId,
  project,
  hasBaseDomain,
}: {
  teamId: string;
  project: Created;
  hasBaseDomain: boolean;
}) {
  const https = project.gitUrl.startsWith("https://");
  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="text-2xl font-semibold tracking-tight">Connect {project.name}</h1>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Deploy key</h2>
          </CardTitle>
          <CardDescription>
            {https
              ? "Not needed for a public repository over HTTPS. For a private one, use its SSH URL and this key."
              : "Add it to the repository as a read-only deploy key, so Zill can fetch it."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <CopyField label="Deploy key" value={project.deployKey} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Webhook</h2>
          </CardTitle>
          <CardDescription>
            With a push webhook, every push to a branch deploys it. Your git server must be able
            to reach this address.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <CopyField label="Webhook URL" value={project.webhookUrl} />
          <CopyField label="Webhook secret" value={project.webhookSecret} />
          <Alert>
            <AlertTitle>Copy the secret now</AlertTitle>
            <AlertDescription>It is shown only once.</AlertDescription>
          </Alert>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>
            <h2>Where to add them</h2>
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p>
            <strong>GitHub:</strong> Settings, Deploy keys, Add deploy key, without write access.
            Then Settings, Webhooks, Add webhook: the webhook URL as payload URL, content type{" "}
            <code className="font-mono">application/json</code> (Zill refuses form-encoded
            webhooks), the secret, and just the push event.
          </p>
          <p>
            <strong>GitLab:</strong> Settings, Repository, Deploy keys, without write access. Then
            Settings, Webhooks: the webhook URL, the secret as secret token, and push events.
          </p>
          <p>
            <strong>Gitea:</strong> Settings, Deploy Keys, read-only. Then Settings, Webhooks, Add
            webhook, Gitea: the webhook URL as target URL, content type{" "}
            <code className="font-mono">application/json</code>, the secret, and push events.
          </p>
        </CardContent>
      </Card>

      {!hasBaseDomain && (
        <Alert>
          <AlertTitle>Set a base domain before the first deploy</AlertTitle>
          <AlertDescription>
            Instances get their host names under it.{" "}
            <Link href={`/teams/${teamId}/settings`} className="underline underline-offset-4">
              Team settings
            </Link>
          </AlertDescription>
        </Alert>
      )}

      <Link href={`/teams/${teamId}/projects/${project.id}`} className={buttonVariants()}>
        Open the project
      </Link>
    </div>
  );
}
