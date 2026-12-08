"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { ConfirmDialog } from "@/components/kit/confirm-dialog";
import { DangerZone } from "@/components/kit/danger-zone";
import { FormFooter } from "@/components/kit/form-footer";
import { FormSection } from "@/components/kit/form-section";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useApiCall } from "@/hooks/use-api-call";
import { useDirtyForm } from "@/hooks/use-dirty-form";
import { api } from "@/lib/api/client";
import { orThrow } from "@/lib/api/error-message";
import type { components } from "@/lib/api/schema";

type Team = Pick<components["schemas"]["TeamDto"], "id" | "name" | "baseDomain" | "tls" | "tlsEmail">;

/**
 * The team's General tab: its name, the domain instances answer under and their
 * certificates, and deleting the team. Only owners change them; others see them.
 */
export function TeamGeneral({ team, canEdit }: { team: Team; canEdit: boolean }) {
  const router = useRouter();
  const id = useId();
  const { formRef, dirty, reset, markSaved } = useDirtyForm();
  const save = useApiCall();
  const [tls, setTls] = useState(team.tls);
  const [saved, setSaved] = useState(false);
  const params = { path: { teamId: team.id } };

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const baseDomain = String(data.get("baseDomain") ?? "").trim();
    const body = {
      name: String(data.get("name")),
      // Without a base domain there is nothing to certify yet.
      ...(baseDomain && {
        baseDomain,
        tls,
        ...(tls === "letsencrypt" && { tlsEmail: String(data.get("tlsEmail")) }),
      }),
    };
    setSaved(false);
    save.run(
      () => api.PATCH("/teams/{teamId}", { params, body }),
      () => {
        markSaved();
        setSaved(true);
        router.refresh(); // the team switcher shows a new name
      },
    );
  }

  function cancel() {
    reset();
    setTls(team.tls);
  }

  return (
    <div className="flex w-full max-w-[720px] flex-col gap-5">
      <form method="post" ref={formRef} onSubmit={onSubmit} className="flex flex-col gap-5">
        {save.error && (
          <Alert variant="destructive">
            <AlertDescription>{save.error}</AlertDescription>
          </Alert>
        )}
        {saved && !dirty && (
          <Alert>
            <AlertDescription>Saved.</AlertDescription>
          </Alert>
        )}
        <FormSection title="Team">
          <Field>
            <FieldLabel htmlFor={`${id}-name`}>Team name</FieldLabel>
            <Input id={`${id}-name`} name="name" defaultValue={team.name} required maxLength={64} disabled={!canEdit} />
          </Field>
        </FormSection>
        <FormSection
          title="Domain and certificates"
          description={
            <>
              Each branch&apos;s instance answers at &lt;branch&gt;-&lt;project&gt;.&lt;base domain&gt;. Those
              names must resolve to the server the instance runs on, for example through a wildcard DNS record.
            </>
          }
        >
          <Field>
            <FieldLabel htmlFor={`${id}-domain`}>Base domain</FieldLabel>
            <Input
              id={`${id}-domain`}
              name="baseDomain"
              defaultValue={team.baseDomain ?? ""}
              placeholder="zill.example.com"
              // Once set, it can change but not go away again (the API keeps it).
              required={team.baseDomain !== null}
              disabled={!canEdit}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${id}-tls`}>Certificates</FieldLabel>
            <NativeSelect
              id={`${id}-tls`}
              defaultValue={team.tls}
              onChange={(event) => setTls(event.target.value as Team["tls"])}
              disabled={!canEdit}
            >
              <NativeSelectOption value="none">None: plain HTTP</NativeSelectOption>
              <NativeSelectOption value="letsencrypt">Let&apos;s Encrypt</NativeSelectOption>
            </NativeSelect>
          </Field>
          {tls === "letsencrypt" && (
            <Field>
              <FieldLabel htmlFor={`${id}-email`}>Let&apos;s Encrypt email</FieldLabel>
              <Input
                id={`${id}-email`}
                name="tlsEmail"
                type="email"
                defaultValue={team.tlsEmail ?? ""}
                required
                disabled={!canEdit}
                aria-describedby={`${id}-email-hint`}
              />
              <FieldDescription id={`${id}-email-hint`}>
                Let&apos;s Encrypt writes here about expiring certificates.
              </FieldDescription>
            </Field>
          )}
        </FormSection>
        {canEdit ? (
          <FormFooter dirty={dirty} saving={save.pending} onCancel={cancel} />
        ) : (
          <p className="text-muted-foreground">Only owners can change this team&apos;s settings.</p>
        )}
      </form>

      {canEdit && (
        <DangerZone
          items={[
            {
              title: "Delete team",
              description:
                "Deletes the team with its memberships and invites. A team that still has servers or projects cannot be deleted.",
              action: (
                <ConfirmDialog
                  trigger="Delete team…"
                  title={`Delete ${team.name}?`}
                  description="Its memberships and invites go with it. This cannot be undone."
                  confirmLabel="Delete team"
                  destructive
                  typeToConfirm={team.name}
                  onConfirm={async () => {
                    await orThrow(api.DELETE("/teams/{teamId}", { params }));
                    router.replace("/");
                    router.refresh();
                  }}
                />
              ),
            },
          ]}
        />
      )}
    </div>
  );
}
