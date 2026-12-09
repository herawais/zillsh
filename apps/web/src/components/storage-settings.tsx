"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { FormFooter } from "@/components/kit/form-footer";
import { FormSection } from "@/components/kit/form-section";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useApiCall } from "@/hooks/use-api-call";
import { useDirtyForm } from "@/hooks/use-dirty-form";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";

type Storage = components["schemas"]["StorageDto"];

/**
 * For owners: the S3-compatible storage backups go to. The API proves access on
 * save; the secret key is write-only.
 */
export function StorageSettings({ teamId, storage }: { teamId: string; storage: Storage | null }) {
  const router = useRouter();
  const { formRef, dirty, reset, markSaved } = useDirtyForm();
  const { pending, error, run } = useApiCall();
  const [saved, setSaved] = useState(false);
  const id = useId();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name)).trim();
    const secretKey = text("secretKey");
    const body = {
      endpoint: text("endpoint"),
      region: text("region"),
      bucket: text("bucket"),
      prefix: text("prefix"),
      accessKey: text("accessKey"),
      ...(secretKey && { secretKey }), // left empty, the stored one stays
      keepDaily: Number(data.get("keepDaily")),
      keepWeekly: Number(data.get("keepWeekly")),
      keepMonthly: Number(data.get("keepMonthly")),
    };
    setSaved(false);
    run(
      () => api.PUT("/teams/{teamId}/backup-storage", { params: { path: { teamId } }, body }),
      () => {
        markSaved();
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
    <form
      method="post"
      ref={formRef}
     
      onSubmit={onSubmit}
      className="flex w-full max-w-[720px] flex-col gap-5"
    >
      {error && (
        <Alert variant="destructive">
          <AlertTitle>The storage refused the check</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
      {saved && !pending && (
        <Alert>
          <AlertTitle>Saved</AlertTitle>
          <AlertDescription>Zillsh wrote a test object to the bucket and deleted it again.</AlertDescription>
        </Alert>
      )}
      <FormSection
        title="S3-compatible storage"
        description="Production instances are backed up every day to this storage; anyone allowed can also back up any instance by hand. Saving checks that Zillsh can write to it."
      >
        {field("endpoint", "Endpoint", {
          type: "url",
          required: true,
          defaultValue: storage?.endpoint,
          placeholder: "https://s3.eu-central-1.amazonaws.com",
        })}
        <div className="grid gap-[18px] sm:grid-cols-2">
          {field("region", "Region", { required: true, defaultValue: storage?.region, placeholder: "eu-central-1" })}
          {field("bucket", "Bucket", { required: true, defaultValue: storage?.bucket })}
        </div>
        {field(
          "prefix",
          "Path prefix",
          { defaultValue: storage?.prefix, placeholder: "zill" },
          "Optional. Backups are stored under it, without slashes at either end.",
        )}
        <div className="grid gap-[18px] sm:grid-cols-2">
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
      </FormSection>
      <FormSection
        title="Scheduled backups to keep"
        description="The newest scheduled backup of each of the last days, weeks and months. Backups made by hand are never deleted."
      >
        <div className="grid grid-cols-3 gap-[18px]">
          {field("keepDaily", "Daily", { type: "number", min: 0, max: 365, required: true, defaultValue: storage?.keepDaily ?? 7 })}
          {field("keepWeekly", "Weekly", { type: "number", min: 0, max: 104, required: true, defaultValue: storage?.keepWeekly ?? 4 })}
          {field("keepMonthly", "Monthly", { type: "number", min: 0, max: 120, required: true, defaultValue: storage?.keepMonthly ?? 3 })}
        </div>
      </FormSection>
      <FormFooter
        dirty={dirty}
        saving={pending}
        onCancel={() => {
          reset();
          setSaved(false);
        }}
      />
    </form>
  );
}
