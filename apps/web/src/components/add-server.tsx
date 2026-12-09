"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { ConnectServer, InstallKey } from "@/components/connect-server";
import { FormFooter } from "@/components/kit/form-footer";
import { FormSection } from "@/components/kit/form-section";
import { PageHeader, type Crumb } from "@/components/kit/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useApiCall } from "@/hooks/use-api-call";
import { useDirtyForm } from "@/hooks/use-dirty-form";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";

/** Adding a server, step by step; the last step opens the server's page. */
export function AddServer({ teamId, breadcrumb }: { teamId: string; breadcrumb: Crumb[] }) {
  const router = useRouter();
  const id = useId();
  const { formRef, dirty, markSaved } = useDirtyForm();
  const { pending, error, run } = useApiCall();
  const [server, setServer] = useState<components["schemas"]["ServerDto"]>();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const body = {
      name: String(data.get("name")),
      host: String(data.get("host")),
      port: Number(data.get("port")),
      user: String(data.get("user")),
    };
    run(
      () => api.POST("/teams/{teamId}/servers", { params: { path: { teamId } }, body }),
      (created) => {
        markSaved();
        setServer(created);
      },
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader breadcrumb={breadcrumb} title="Add server" meta="An Ubuntu server that Zillsh reaches over SSH." />

      <div className="flex w-full max-w-[720px] flex-col gap-5">
        {server ? (
          <FormSection title="The server">
            <p>
              {server.name}:{" "}
              <span className="font-mono">
                {server.user}@{server.host}:{server.port}
              </span>
            </p>
          </FormSection>
        ) : (
          <form
            method="post"
            ref={formRef}
           
            onSubmit={onSubmit}
            className="flex flex-col gap-5"
          >
            <FormSection title="The server" description="Where Zillsh connects, and as whom.">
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
                  The user Zillsh logs in as: root, or a user with sudo without a password.
                </FieldDescription>
              </Field>
            </FormSection>
            <FormFooter
              dirty={dirty}
              saving={pending}
              onCancel={() => router.push(`/teams/${teamId}/servers`)}
            />
          </form>
        )}

        {server && (
          <>
            <FormSection title="Install Zillsh's key">
              <InstallKey server={server} />
            </FormSection>
            <ConnectServer
              teamId={teamId}
              server={server}
              onBootstrapped={() => router.push(`/teams/${teamId}/servers/${server.id}`)}
            />
          </>
        )}
      </div>
    </div>
  );
}
