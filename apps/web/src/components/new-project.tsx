"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { CopyField } from "@/components/copy-field";
import { FormFooter } from "@/components/kit/form-footer";
import { FormSection } from "@/components/kit/form-section";
import { PageHeader, type Crumb } from "@/components/kit/page-header";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useApiCall } from "@/hooks/use-api-call";
import { useDirtyForm } from "@/hooks/use-dirty-form";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";

type Created = components["schemas"]["CreatedProjectDto"];
type OdooVersion = components["schemas"]["NewProjectDto"]["odooVersion"];

const odooVersions: OdooVersion[] = ["19.0", "18.0", "17.0", "16.0"];

/** Creates a project, then shows once what to add to the repository. */
export function NewProject({
  teamId,
  breadcrumb,
  servers,
  hasBaseDomain,
}: {
  teamId: string;
  breadcrumb: Crumb[];
  servers: { id: string; name: string; status: string }[];
  hasBaseDomain: boolean;
}) {
  const router = useRouter();
  const id = useId();
  const { formRef, dirty, markSaved } = useDirtyForm();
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
    run(
      () => api.POST("/teams/{teamId}/projects", { params: { path: { teamId } }, body }),
      (project) => {
        markSaved();
        setCreated(project);
      },
    );
  }

  if (created) return <Connect teamId={teamId} breadcrumb={breadcrumb} project={created} hasBaseDomain={hasBaseDomain} />;

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        breadcrumb={breadcrumb}
        title="New project"
        meta="A repository of Odoo addons. Each branch gets its own instance."
      />
      <form method="post" ref={formRef} onSubmit={onSubmit} className="flex w-full max-w-[720px] flex-col gap-5">
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <FormSection title="The repository" description="Its name in Zillsh, and where its code comes from.">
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
              className="font-mono"
              spellCheck={false}
              aria-describedby={`${id}-git-hint`}
            />
            <FieldDescription id={`${id}-git-hint`}>
              An SSH URL uses the deploy key Zillsh shows next. An HTTPS URL works for public repositories.
            </FieldDescription>
          </Field>
        </FormSection>
        <FormSection title="Where it runs" description="Fixed once the project is created: its instances are built for them.">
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
        </FormSection>
        <FormFooter
          dirty={dirty}
          saving={pending}
          onCancel={() => router.push(`/teams/${teamId}/projects`)}
          submitLabel="Create project"
          savingLabel="Creating…"
        />
      </form>
    </div>
  );
}

function Connect({
  teamId,
  breadcrumb,
  project,
  hasBaseDomain,
}: {
  teamId: string;
  breadcrumb: Crumb[];
  project: Created;
  hasBaseDomain: boolean;
}) {
  const https = project.gitUrl.startsWith("https://");
  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        breadcrumb={breadcrumb}
        title={`Connect ${project.name}`}
        meta="Add these to the repository, so that Zillsh can fetch it and every push deploys."
        actions={{ primary: { label: "Open the project", href: `/teams/${teamId}/projects/${project.id}` } }}
      />
      <div className="flex w-full max-w-[720px] flex-col gap-5">
        {!hasBaseDomain && (
          <Alert>
            <AlertTitle>Set a base domain before the first deploy</AlertTitle>
            <AlertDescription>
              Instances get their host names under it.{" "}
              <Link href={`/teams/${teamId}/settings/general`} className="underline underline-offset-4">
                Team settings
              </Link>
            </AlertDescription>
          </Alert>
        )}
        <FormSection
          title="Deploy key"
          description={
            https
              ? "Not needed for a public repository over HTTPS. For a private one, use its SSH URL and this key."
              : "Add it to the repository as a read-only deploy key, so Zillsh can fetch it."
          }
        >
          <CopyField label="Deploy key" value={project.deployKey} />
        </FormSection>
        <FormSection
          title="Webhook"
          description="With a push webhook, every push to a branch deploys it. Your git server must be able to reach this address."
        >
          <CopyField label="Webhook URL" value={project.webhookUrl} />
          <CopyField label="Webhook secret" value={project.webhookSecret} />
          <Alert>
            <AlertTitle>Copy the secret now</AlertTitle>
            <AlertDescription>It is shown only once.</AlertDescription>
          </Alert>
        </FormSection>
        <FormSection title="Where to add them">
          <p>
            <strong>GitHub:</strong> Settings, Deploy keys, Add deploy key, without write access. Then Settings,
            Webhooks, Add webhook: the webhook URL as payload URL, content type{" "}
            <code className="font-mono">application/json</code> (Zillsh refuses form-encoded webhooks), the secret, and
            just the push event.
          </p>
          <p>
            <strong>GitLab:</strong> Settings, Repository, Deploy keys, without write access. Then Settings, Webhooks:
            the webhook URL, the secret as secret token, and push events.
          </p>
          <p>
            <strong>Gitea:</strong> Settings, Deploy Keys, read-only. Then Settings, Webhooks, Add webhook, Gitea: the
            webhook URL as target URL, content type <code className="font-mono">application/json</code>, the secret,
            and push events.
          </p>
        </FormSection>
      </div>
    </div>
  );
}
