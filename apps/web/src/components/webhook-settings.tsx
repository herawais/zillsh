"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { CopyField } from "@/components/copy-field";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useApiCall } from "@/hooks/use-api-call";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";

/** For owners: where the team's notifications are also sent, and the secret that signs them. */
export function WebhookSettings({ teamId, url }: { teamId: string; url: string | null }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const save = useApiCall();
  const remove = useApiCall();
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
        setSecret(webhook.secret);
        router.refresh();
      },
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Notifications</h2>
        </CardTitle>
        <CardDescription>
          Zill also posts each notification as JSON to a webhook, such as a Slack or Mattermost
          incoming webhook. Saving a URL gives the webhook a new secret.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <form method="post" onSubmit={onSubmit}>
          <FieldGroup>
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
            <div className="flex flex-wrap gap-2">
              <Button type="submit" disabled={!hydrated || save.pending}>
                {save.pending ? "Saving…" : "Save webhook"}
              </Button>
              {url && (
                <Button
                  type="button"
                  variant="outline"
                  disabled={!hydrated || remove.pending}
                  onClick={() => {
                    setSecret(undefined);
                    remove.run(
                      () => api.DELETE("/teams/{teamId}/webhook", { params }),
                      () => {
                        setRemoved(true);
                        router.refresh();
                      },
                    );
                  }}
                >
                  Remove webhook
                </Button>
              )}
            </div>
          </FieldGroup>
        </form>
        {remove.error && (
          <Alert variant="destructive">
            <AlertDescription>{remove.error}</AlertDescription>
          </Alert>
        )}
        {removed && <p className="text-sm text-muted-foreground">The webhook is removed.</p>}
        {!url && !removed && !secret && (
          <p className="text-sm text-muted-foreground">No webhook is set.</p>
        )}
        {secret && (
          <div className="space-y-3">
            <CopyField label="Webhook secret" value={secret} />
            <Alert>
              <AlertTitle>Copy the secret now</AlertTitle>
              <AlertDescription>
                It is shown only once. Each request carries{" "}
                <code className="font-mono">X-Zill-Signature: sha256=…</code>, the HMAC-SHA256
                of its body with this secret.
              </AlertDescription>
            </Alert>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
