"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useApiCall } from "@/hooks/use-api-call";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";

type Storage = components["schemas"]["StorageDto"];

/**
 * For owners: the S3-compatible storage backups go to. The API proves access on
 * save; the secret key is write-only.
 */
export function StorageSettings({ teamId, storage }: { teamId: string; storage: Storage | null }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const { pending, error, run } = useApiCall();
  const [saved, setSaved] = useState(false);
  const id = useId();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name)).trim();
    const secretKey = text("secretKey");
    const body = {
      endpoint: text("endpoint"),
      region: text("region"),
      bucket: text("bucket"),
      prefix: text("prefix"),
      accessKey: text("accessKey"),
      ...(secretKey && { secretKey }), // left empty, the stored one stays
      keepDaily: Number(form.get("keepDaily")),
      keepWeekly: Number(form.get("keepWeekly")),
      keepMonthly: Number(form.get("keepMonthly")),
    };
    setSaved(false);
    run(
      () => api.PUT("/teams/{teamId}/backup-storage", { params: { path: { teamId } }, body }),
      () => {
        setSaved(true);
        router.refresh();
      },
    );
  }

  const field = (name: string, label: string, props: React.ComponentProps<typeof Input>, hint?: string) => (
    <Field>
      <FieldLabel htmlFor={`${id}-${name}`}>{label}</FieldLabel>
      <Input id={`${id}-${name}`} name={name} aria-describedby={hint && `${id}-${name}-hint`} {...props} />
      {hint && <FieldDescription id={`${id}-${name}-hint`}>{hint}</FieldDescription>}
    </Field>
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Backups</h2>
        </CardTitle>
        <CardDescription>
          Production instances are backed up every day to this S3-compatible storage; anyone
          allowed can also back up any instance by hand. Saving checks that Zill can write to it.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form method="post" onSubmit={onSubmit}>
          <FieldGroup>
            {error && (
              <Alert variant="destructive">
                <AlertTitle>The storage refused the check</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            {saved && !pending && (
              <Alert>
                <AlertTitle>Saved</AlertTitle>
                <AlertDescription>Zill wrote a test object to the bucket and deleted it again.</AlertDescription>
              </Alert>
            )}
            {field("endpoint", "Endpoint", {
              type: "url",
              required: true,
              defaultValue: storage?.endpoint,
              placeholder: "https://s3.eu-central-1.amazonaws.com",
            })}
            <div className="grid gap-4 sm:grid-cols-2">
              {field("region", "Region", { required: true, defaultValue: storage?.region, placeholder: "eu-central-1" })}
              {field("bucket", "Bucket", { required: true, defaultValue: storage?.bucket })}
            </div>
            {field(
              "prefix",
              "Path prefix",
              { defaultValue: storage?.prefix, placeholder: "zill" },
              "Optional. Backups are stored under it, without slashes at either end.",
            )}
            <div className="grid gap-4 sm:grid-cols-2">
              {field("accessKey", "Access key", { required: true, autoComplete: "off", defaultValue: storage?.accessKey })}
              {field(
                "secretKey",
                "Secret key",
                {
                  type: "password",
                  autoComplete: "new-password",
                  required: !storage,
                  placeholder: storage ? "Stored" : undefined,
                },
                storage ? "Never shown again. Leave it empty to keep the stored one." : "Never shown again.",
              )}
            </div>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Scheduled backups to keep</legend>
              <div className="grid grid-cols-3 gap-4">
                {field("keepDaily", "Daily", { type: "number", min: 0, max: 365, required: true, defaultValue: storage?.keepDaily ?? 7 })}
                {field("keepWeekly", "Weekly", { type: "number", min: 0, max: 104, required: true, defaultValue: storage?.keepWeekly ?? 4 })}
                {field("keepMonthly", "Monthly", { type: "number", min: 0, max: 120, required: true, defaultValue: storage?.keepMonthly ?? 3 })}
              </div>
            </fieldset>
            <Button type="submit" className="w-fit" disabled={!hydrated || pending}>
              {pending ? "Checking and saving…" : "Save storage"}
            </Button>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  );
}
