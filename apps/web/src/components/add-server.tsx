"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { ConnectServer, InstallKey } from "@/components/connect-server";
import { FormFooter } from "@/components/kit/form-footer";
import { FormSection } from "@/components/kit/form-section";
import { PageHeader, type Crumb } from "@/components/kit/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Field, FieldContent, FieldDescription, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useApiCall } from "@/hooks/use-api-call";
import { useDirtyForm } from "@/hooks/use-dirty-form";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";

type Choice = "this" | "other";

/**
 * Adding a server. When Zillsh's installer allowed it (`thisServer.available`),
 * the page starts with a choice: the machine Zillsh runs on, or another server.
 */
export function AddServer({
  teamId,
  breadcrumb,
  thisServer,
}: {
  teamId: string;
  breadcrumb: Crumb[];
  thisServer?: components["schemas"]["ThisServerDto"];
}) {
  const id = useId();
  const offered = thisServer?.available ?? false;
  const taken = thisServer?.taken ?? false;
  const [choice, setChoice] = useState<Choice>(offered && !taken ? "this" : "other");
  // Once another server exists, its next steps follow and the choice is made.
  const [created, setCreated] = useState(false);

  return (
    <div className="flex flex-col gap-5">
      <PageHeader breadcrumb={breadcrumb} title="Add server" meta="An Ubuntu server that Zillsh reaches over SSH." />

      <div className="flex w-full max-w-[720px] flex-col gap-5">
        {offered && !created && (
          <FormSection title="Which server">
            <RadioGroup aria-label="Which server" value={choice} onValueChange={(value) => setChoice(value as Choice)}>
              <FieldLabel htmlFor={`${id}-this`}>
                <Field orientation="horizontal" data-disabled={taken || undefined}>
                  <FieldContent>
                    <FieldTitle>This server (where Zillsh runs)</FieldTitle>
                    <FieldDescription>
                      {taken
                        ? "Managed by another team. Only one team at a time can manage it."
                        : "Zillsh's installer prepared it: there's no address to type and no key to copy."}
                    </FieldDescription>
                  </FieldContent>
                  <RadioGroupItem id={`${id}-this`} value="this" disabled={taken} />
                </Field>
              </FieldLabel>
              <FieldLabel htmlFor={`${id}-other`}>
                <Field orientation="horizontal">
                  <FieldContent>
                    <FieldTitle>Another server</FieldTitle>
                    <FieldDescription>Any Ubuntu server that Zillsh reaches over SSH.</FieldDescription>
                  </FieldContent>
                  <RadioGroupItem id={`${id}-other`} value="other" />
                </Field>
              </FieldLabel>
            </RadioGroup>
          </FormSection>
        )}

        {choice === "this" ? (
          <AddThisServer teamId={teamId} />
        ) : (
          <AddAnotherServer teamId={teamId} onCreated={() => setCreated(true)} />
        )}
      </div>
    </div>
  );
}

/** The machine Zillsh runs on: a name, then its page with the bootstrap running. */
function AddThisServer({ teamId }: { teamId: string }) {
  const router = useRouter();
  const id = useId();
  const { formRef, dirty, markSaved } = useDirtyForm();
  const { pending, error, run } = useApiCall();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get("name"));
    run(
      () => api.POST("/teams/{teamId}/this-server", { params: { path: { teamId } }, body: { name } }),
      (server) => {
        markSaved();
        router.push(`/teams/${teamId}/servers/${server.id}`);
      },
    );
  }

  return (
    <form method="post" ref={formRef} onSubmit={onSubmit} className="flex flex-col gap-5">
      <FormSection
        title="This server"
        description="Zillsh logs in to it as root, from its own containers only, and starts its bootstrap."
      >
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <Field>
          <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
          <Input id={`${id}-name`} name="name" required maxLength={64} />
        </Field>
        <Alert>
          <AlertDescription>
            An Odoo instance that escapes its Linux user here could reach Zillsh and the SSH keys of your other servers.
          </AlertDescription>
        </Alert>
      </FormSection>
      <FormFooter
        dirty={dirty}
        saving={pending}
        submitLabel="Add server"
        savingLabel="Adding…"
        onCancel={() => router.push(`/teams/${teamId}/servers`)}
      />
    </form>
  );
}

/** Any other server, step by step; the last step opens the server's page. */
function AddAnotherServer({ teamId, onCreated }: { teamId: string; onCreated(): void }) {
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
        onCreated();
      },
    );
  }

  if (server) {
    return (
      <>
        <FormSection title="The server">
          <p>
            {server.name}:{" "}
            <span className="font-mono">
              {server.user}@{server.host}:{server.port}
            </span>
          </p>
        </FormSection>
        <FormSection title="Install Zillsh's key">
          <InstallKey server={server} />
        </FormSection>
        <ConnectServer
          teamId={teamId}
          server={server}
          onBootstrapped={() => router.push(`/teams/${teamId}/servers/${server.id}`)}
        />
      </>
    );
  }

  return (
    <form method="post" ref={formRef} onSubmit={onSubmit} className="flex flex-col gap-5">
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
      <FormFooter dirty={dirty} saving={pending} onCancel={() => router.push(`/teams/${teamId}/servers`)} />
    </form>
  );
}
