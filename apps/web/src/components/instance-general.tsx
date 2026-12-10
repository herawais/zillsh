"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition, type FormEvent } from "react";
import { ConfirmDialog } from "@/components/kit/confirm-dialog";
import { FormFooter } from "@/components/kit/form-footer";
import { FormSection } from "@/components/kit/form-section";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { useDirtyForm } from "@/hooks/use-dirty-form";
import { api } from "@/lib/api/client";
import { orThrow } from "@/lib/api/error-message";
import type { components } from "@/lib/api/schema";
import { fieldErrors } from "@/lib/field-errors";
import { cn } from "@/lib/utils";

type Instance = Pick<
  components["schemas"]["InstanceDetailDto"],
  "id" | "name" | "serverName" | "odooVersion" | "domain" | "production"
>;
type Update = components["schemas"]["UpdateDto"];

/** What switching production changes, for its confirm: decision 0004 and the spec's Production. */
export function productionChange(name: string, next: boolean): { title: string; description: string } {
  return next
    ? {
        title: `Make ${name} production?`,
        description: `Its mail is sent for real, it is backed up daily, its Mail tab goes away and developers lose its shell. An update applies it and restarts Odoo.`,
      }
    : {
        title: `Take ${name} off production?`,
        description: `Its mail is caught instead of sent, its daily backups stop, and developers get its shell back. An update applies it and restarts Odoo.`,
      };
}

/**
 * The General section of an instance's Settings tab: its name, server and Odoo
 * version, which never change; its domain, which owners and admins change with
 * Save; and the Production switch, which owners flip after a confirm that names
 * what changes. Each change queues an update, which the notice links to.
 */
export function InstanceGeneral({
  teamId,
  instance,
  baseDomain,
  letsEncrypt,
  canEdit,
  canSwitchProduction,
}: {
  teamId: string;
  instance: Instance;
  baseDomain: string | null;
  /** Whether the team's sites get Let's Encrypt certificates. */
  letsEncrypt: boolean;
  canEdit: boolean;
  canSwitchProduction: boolean;
}) {
  const router = useRouter();
  const id = useId();
  const { formRef, dirty, reset, markSaved } = useDirtyForm();
  const [saving, startSaving] = useTransition();
  const [errors, setErrors] = useState<ReturnType<typeof fieldErrors<"domain">>>();
  const [switching, setSwitching] = useState<boolean | null>(null);
  const [queued, setQueued] = useState<{ text: string; update: Update | null }>();
  const base = `/teams/${teamId}/instances/${instance.id}`;
  const params = { path: { teamId, instanceId: instance.id } };

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const domain = String(new FormData(event.currentTarget).get("domain") ?? "").trim().toLowerCase();
    setErrors(undefined);
    setQueued(undefined);
    startSaving(async () => {
      try {
        const { data, error, response } = await api.PATCH("/teams/{teamId}/instances/{instanceId}", {
          params,
          body: { domain: domain || null },
        });
        if (!response.ok || !data) {
          setErrors(fieldErrors(error, ["domain"] as const, (message) => (/host name|domain/i.test(message) ? "domain" : undefined)));
          return;
        }
        markSaved();
        setQueued({ text: data.update ? "Saved. An update moves the site to the new domain." : "Saved.", update: data.update });
        router.refresh();
      } catch {
        setErrors({ byField: {}, form: ["The dashboard cannot be reached. Try again."] });
      }
    });
  }

  const domainError = errors?.byField.domain;
  const change = switching === null ? null : productionChange(instance.name, switching);
  const defaultHost = baseDomain ? `${instance.name}.${baseDomain}` : null;

  return (
    <>
      <form method="post" ref={formRef} onSubmit={onSubmit} className="flex flex-col gap-5">
        {errors && errors.form.length > 0 && (
          <Alert variant="destructive">
            <AlertDescription>{errors.form.join(" ")}</AlertDescription>
          </Alert>
        )}
        {queued && !dirty && (
          <p role="status" className="text-sm text-muted-foreground">
            {queued.text}
            {queued.update && (
              <>
                {" "}
                <Link href={`${base}/updates/${queued.update.id}`} className="font-semibold text-primary hover:underline">
                  View the update
                </Link>
              </>
            )}
          </p>
        )}
        <FormSection
          title="General"
          description="Its name, server and Odoo version never change. Changing its domain or switching production queues an update."
        >
          {/* Fixed at creation: shown as text, not as fields. */}
          <dl className="grid gap-[18px] sm:grid-cols-3">
            {(
              [
                ["Name", instance.name, "font-mono"],
                ["Server", instance.serverName, ""],
                ["Odoo version", instance.odooVersion, ""],
              ] as const
            ).map(([label, value, font]) => (
              <div key={label} className="flex min-w-0 flex-col gap-1.5">
                <dt className="text-sm leading-snug font-medium">{label}</dt>
                <dd className={cn("text-sm [overflow-wrap:anywhere] text-muted-foreground", font)}>{value}</dd>
              </div>
            ))}
          </dl>
          <Field data-invalid={domainError ? true : undefined}>
            <FieldLabel htmlFor={`${id}-domain`}>Domain</FieldLabel>
            <Input
              id={`${id}-domain`}
              name="domain"
              defaultValue={instance.domain ?? ""}
              placeholder={defaultHost ?? "shop.example.com"}
              // Without a base domain the instance has no other name to fall back on.
              required={!baseDomain}
              autoComplete="off"
              spellCheck={false}
              disabled={!canEdit}
              aria-invalid={domainError ? true : undefined}
              aria-describedby={`${id}-domain-hint${domainError ? ` ${id}-domain-error` : ""}`}
            />
            <FieldDescription id={`${id}-domain-hint`}>
              {defaultHost ? `Leave empty for ${defaultHost}. ` : ""}It must resolve to {instance.serverName}.
              {letsEncrypt ? " A new domain gets its certificate from Let's Encrypt." : ""}
            </FieldDescription>
            {domainError && <FieldError id={`${id}-domain-error`}>{domainError.join(" ")}</FieldError>}
          </Field>
          <Field orientation="horizontal">
            <Switch
              id={`${id}-production`}
              checked={instance.production}
              disabled={!canSwitchProduction}
              onCheckedChange={(next) => setSwitching(next)}
              aria-describedby={`${id}-production-hint`}
            />
            <FieldContent>
              <FieldLabel htmlFor={`${id}-production`}>Production</FieldLabel>
              <FieldDescription id={`${id}-production-hint`}>
                On: mail is sent, a backup runs daily and the stricter rules apply.
                {canSwitchProduction ? " Switching it asks first." : " Only owners switch it."}
              </FieldDescription>
            </FieldContent>
          </Field>
        </FormSection>
        {canEdit ? (
          <FormFooter
            dirty={dirty}
            saving={saving}
            // The Settings tab shows a section's footer once its form has changes.
            onlyWhenDirty
            onCancel={() => {
              reset();
              setErrors(undefined);
            }}
          />
        ) : (
          <p className="text-muted-foreground">Only owners and admins can change this instance&apos;s settings.</p>
        )}
      </form>
      <ConfirmDialog
        title={change?.title ?? ""}
        description={change?.description ?? ""}
        confirmLabel={switching ? "Make it production" : "Take it off production"}
        destructive={switching === false}
        open={switching !== null}
        onOpenChange={(open) => !open && setSwitching(null)}
        onConfirm={async () => {
          if (switching === null) return;
          const result = await orThrow(
            api.PATCH("/teams/{teamId}/instances/{instanceId}", { params, body: { production: switching } }),
          );
          setQueued({
            text: switching ? `${instance.name} is production now.` : `${instance.name} is off production now.`,
            update: result.update,
          });
          router.refresh();
        }}
      />
    </>
  );
}
