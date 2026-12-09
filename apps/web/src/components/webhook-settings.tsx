"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { CopyField } from "@/components/copy-field";
import { ConfirmDialog } from "@/components/kit/confirm-dialog";
import { DangerZone } from "@/components/kit/danger-zone";
import { FormFooter } from "@/components/kit/form-footer";
import { FormSection } from "@/components/kit/form-section";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useApiCall } from "@/hooks/use-api-call";
import { useDirtyForm } from "@/hooks/use-dirty-form";
import { api } from "@/lib/api/client";
import { orThrow } from "@/lib/api/error-message";

/** For owners: where the team's notifications are also sent, and the secret that signs them. */
export function WebhookSettings({ teamId, url }: { teamId: string; url: string | null }) {
  const router = useRouter();
  const { formRef, dirty, reset, markSaved } = useDirtyForm();
  const save = useApiCall();
  const [secret, setSecret] = useState<string>();
  const [removed, setRemoved] = useState(false);
  const id = useId();
  const params = { path: { teamId } };

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const body = { url: String(new FormData(event.currentTarget).get("url")) };
    setSecret(undefined);
    setRemoved(false);
    save.run(
      () => api.PUT("/teams/{teamId}/webhook", { params, body }),
      (webhook) => {
        markSaved();
        setSecret(webhook.secret);
        router.refresh();
      },
    );
  }

  async function remove() {
    await orThrow(api.DELETE("/teams/{teamId}/webhook", { params }));
    // The field is not controlled: empty it, and start comparing from there.
    const field = formRef.current?.elements.namedItem("url");
    if (field instanceof HTMLInputElement) field.value = "";
    markSaved();
    setSecret(undefined);
    setRemoved(true);
    router.refresh();
  }

  return (
    <div className="flex w-full max-w-[720px] flex-col gap-5">
      <form method="post" ref={formRef} onSubmit={onSubmit} className="flex flex-col gap-5">
        <FormSection
          title="Webhook"
          description="Zillsh also posts each notification as JSON to a webhook, such as a Slack or Mattermost incoming webhook. Saving a URL gives the webhook a new secret."
        >
          {save.error && (
            <Alert variant="destructive">
              <AlertDescription>{save.error}</AlertDescription>
            </Alert>
          )}
          <Field>
            <FieldLabel htmlFor={`${id}-url`}>Webhook URL</FieldLabel>
            <Input
              id={`${id}-url`}
              name="url"
              type="url"
              required
              defaultValue={url ?? ""}
              placeholder="https://hooks.example.com/zill"
            />
          </Field>
          {removed && <p className="text-muted-foreground">The webhook is removed.</p>}
          {!url && !removed && !secret && <p className="text-muted-foreground">No webhook is set.</p>}
          {secret && (
            <>
              <CopyField label="Webhook secret" value={secret} />
              <Alert>
                <AlertTitle>Copy the secret now</AlertTitle>
                <AlertDescription>
                  It is shown only once. Each request carries{" "}
                  <code className="font-mono">X-Zill-Signature: sha256=…</code>, the HMAC-SHA256 of its body with
                  this secret.
                </AlertDescription>
              </Alert>
            </>
          )}
        </FormSection>
        <FormFooter dirty={dirty} saving={save.pending} onCancel={reset} />
      </form>

      {url && !removed && (
        <DangerZone
          items={[
            {
              title: "Remove webhook",
              description: "Zillsh stops posting notifications to it. They still show in the dashboard.",
              action: (
                <ConfirmDialog
                  trigger="Remove webhook…"
                  title="Remove the webhook?"
                  description="Zillsh stops posting this team's notifications to it, and forgets its secret."
                  confirmLabel="Remove webhook"
                  destructive
                  onConfirm={remove}
                />
              ),
            },
          ]}
        />
      )}
    </div>
  );
}
