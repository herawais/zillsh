"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition, type FormEvent } from "react";
import { CopyField } from "@/components/copy-field";
import { useUpdateNow } from "@/components/update-now";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldContent,
  FieldDescription,
  FieldError,
  FieldLabel,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";
import { fieldErrors } from "@/lib/field-errors";

type Repository = components["schemas"]["RepositoryDto"];
type Kind = Repository["kind"];
type Instance = { id: string; name: string; production: boolean; odooVersion: string };

/** Odoo's own Enterprise repository: private, so a deploy key of the team's GitHub account reaches it. */
export const ENTERPRISE_URL = "git@github.com:odoo/enterprise.git";

/**
 * How Zillsh reaches a repository and hears its pushes: the public deploy key,
 * and with `webhook`, the webhook's URL and secret (null for developers), each
 * with a copy button and where it goes on GitHub.
 */
export function RepositoryAccess({
  repository,
  webhook,
}: {
  repository: Pick<Repository, "deployKey" | "webhookUrl" | "webhookSecret">;
  webhook: boolean;
}) {
  return (
    <div className="grid gap-4">
      <div className="grid gap-1.5">
        <CopyField label="Deploy key" value={repository.deployKey} />
        <p className="text-[13px] text-muted-foreground">
          Add it to the repository as a read-only deploy key (GitHub: Settings → Deploy keys).
        </p>
      </div>
      {webhook && (
        <div className="grid gap-3">
          <CopyField label="Webhook URL" value={repository.webhookUrl} />
          {repository.webhookSecret && <CopyField label="Webhook secret" value={repository.webhookSecret} />}
          <p className="text-[13px] text-muted-foreground">
            Add a webhook with this URL and secret (GitHub: Settings → Webhooks). Content type{" "}
            <code className="font-mono">application/json</code>, push events only.
          </p>
        </div>
      )}
    </div>
  );
}

const FIELDS = ["url", "branch", "kind", "updateOnPush"] as const;
type FieldName = (typeof FIELDS)[number];

/**
 * The Repositories tab's "Attach repository", in two views. First the kind
 * (Addons, or Odoo Enterprise with Odoo's URL prefilled and the branch locked
 * to the instance's version), the URL, the branch and Update on push. Attach
 * stores it and queues nothing; the dialog then shows the deploy key, and the
 * webhook when Update on push is on, to add on the git host, with **Deploy it**
 * (an update of the instance, whose page opens) or **Later**.
 */
export function AttachRepositoryDialog({
  teamId,
  instance,
  hasEnterprise,
  open,
  onOpenChange,
}: {
  teamId: string;
  instance: Instance;
  /** An instance has one Enterprise repository at most. */
  hasEnterprise: boolean;
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const [attached, setAttached] = useState<Repository>();
  const deploy = useUpdateNow(teamId, instance);

  function reset() {
    setAttached(undefined);
    deploy.clearError();
    onOpenChange(false);
  }
  const close = () => !deploy.pending && reset();

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
        <DialogContent className="sm:max-w-lg" showCloseButton={false}>
          {attached ? (
            <div className="grid gap-4">
              <DialogHeader>
                <DialogTitle>Give Zillsh access to {attached.name}</DialogTitle>
                <DialogDescription>
                  {attached.name} is attached. Nothing changes on the server until it is deployed: add the key
                  {attached.updateOnPush ? " and the webhook" : ""} first.
                </DialogDescription>
              </DialogHeader>
              <RepositoryAccess repository={attached} webhook={attached.updateOnPush} />
              {deploy.error && (
                <p role="alert" className="text-sm text-destructive">
                  {deploy.error}
                </p>
              )}
              <DialogFooter>
                <Button type="button" variant="outline" disabled={deploy.pending} onClick={close}>
                  Later
                </Button>
                <Button type="button" disabled={deploy.pending} onClick={() => deploy.start("none", reset)}>
                  {deploy.pending ? "Deploying…" : "Deploy it"}
                </Button>
              </DialogFooter>
            </div>
          ) : (
            // Mounted only while open: every opening starts from a blank form.
            open && (
              <AttachForm teamId={teamId} instance={instance} hasEnterprise={hasEnterprise} onAttached={setAttached} />
            )
          )}
        </DialogContent>
      </Dialog>
      {deploy.dialog}
    </>
  );
}

function AttachForm({
  teamId,
  instance,
  hasEnterprise,
  onAttached,
}: {
  teamId: string;
  instance: Instance;
  hasEnterprise: boolean;
  onAttached(repository: Repository): void;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const id = useId();
  const [kind, setKind] = useState<Kind>("addons");
  const [url, setUrl] = useState("");
  const [branch, setBranch] = useState("main");
  // Production defaults to Update on push off; so does Odoo's repository, whose webhooks only Odoo sets.
  const [updateOnPush, setUpdateOnPush] = useState(!instance.production);
  const [errors, setErrors] = useState<ReturnType<typeof fieldErrors<FieldName>>>();
  const [pending, startTransition] = useTransition();
  const enterprise = kind === "enterprise";

  function chooseKind(next: Kind) {
    setKind(next);
    setErrors(undefined);
    if (next === "enterprise") {
      if (!url.trim()) setUrl(ENTERPRISE_URL);
      setUpdateOnPush(false);
    } else {
      if (url === ENTERPRISE_URL) setUrl("");
      setBranch((current) => (current === instance.odooVersion ? "main" : current));
      setUpdateOnPush(!instance.production);
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setErrors(undefined);
    startTransition(async () => {
      try {
        const { data, error, response } = await api.POST("/teams/{teamId}/instances/{instanceId}/repositories", {
          params: { path: { teamId, instanceId: instance.id } },
          body: { kind, url: url.trim(), branch: enterprise ? instance.odooVersion : branch.trim(), updateOnPush },
        });
        if (!response.ok || !data) {
          setErrors(fieldErrors(error, FIELDS));
          return;
        }
        onAttached(data);
        router.refresh();
      } catch {
        setErrors({ byField: {}, form: ["The dashboard cannot be reached. Try again."] });
      }
    });
  }

  const invalid = (field: FieldName) => (errors?.byField[field] ? true : undefined);
  const describedBy = (field: FieldName, hint?: string) =>
    [hint, errors?.byField[field] && `${id}-${field}-error`].filter(Boolean).join(" ") || undefined;
  const fieldError = (field: FieldName) =>
    errors?.byField[field] && <FieldError id={`${id}-${field}-error`}>{errors.byField[field].join(" ")}</FieldError>;

  const kindOption = (value: Kind, title: string, description: string, disabled = false) => (
    <FieldLabel htmlFor={`${id}-${value}`}>
      <Field orientation="horizontal" data-disabled={disabled || undefined}>
        <RadioGroupItem id={`${id}-${value}`} value={value} disabled={disabled} />
        <FieldContent>
          <FieldTitle>{title}</FieldTitle>
          <FieldDescription>{description}</FieldDescription>
        </FieldContent>
      </Field>
    </FieldLabel>
  );

  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Attach a repository</DialogTitle>
        <DialogDescription>
          Zillsh clones it with a deploy key of its own. Attaching changes nothing on the server until it is deployed.
        </DialogDescription>
      </DialogHeader>
      <RadioGroup aria-label="Kind" value={kind} onValueChange={(value) => chooseKind(value as Kind)}>
        {kindOption("addons", "Addons", "A repository of your own modules.")}
        {kindOption(
          "enterprise",
          "Odoo Enterprise",
          hasEnterprise
            ? "Already attached: an instance has one."
            : `Odoo's Enterprise modules at ${instance.odooVersion}. The instance becomes Enterprise.`,
          hasEnterprise,
        )}
      </RadioGroup>
      <Field data-invalid={invalid("url")}>
        <FieldLabel htmlFor={`${id}-url`}>URL</FieldLabel>
        <Input
          id={`${id}-url`}
          required
          autoComplete="off"
          spellCheck={false}
          placeholder="git@github.com:acme/addons.git"
          className="font-mono"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          aria-invalid={invalid("url")}
          aria-describedby={describedBy("url", `${id}-url-hint`)}
        />
        <FieldDescription id={`${id}-url-hint`}>
          SSH, to use the deploy key; HTTPS works for public repositories.
        </FieldDescription>
        {fieldError("url")}
      </Field>
      <Field data-invalid={invalid("branch")}>
        <FieldLabel htmlFor={`${id}-branch`}>Branch</FieldLabel>
        <Input
          id={`${id}-branch`}
          required
          autoComplete="off"
          spellCheck={false}
          className="font-mono"
          value={enterprise ? instance.odooVersion : branch}
          readOnly={enterprise}
          onChange={(event) => setBranch(event.target.value)}
          aria-invalid={invalid("branch")}
          aria-describedby={describedBy("branch", enterprise ? `${id}-branch-hint` : undefined)}
        />
        {enterprise && (
          <FieldDescription id={`${id}-branch-hint`}>
            Locked to the instance&apos;s Odoo version.
          </FieldDescription>
        )}
        {fieldError("branch")}
      </Field>
      <Field orientation="horizontal" data-invalid={invalid("updateOnPush")}>
        <Switch
          id={`${id}-push`}
          checked={updateOnPush}
          onCheckedChange={setUpdateOnPush}
          aria-describedby={describedBy("updateOnPush", `${id}-push-hint`)}
        />
        <FieldContent>
          <FieldLabel htmlFor={`${id}-push`}>Update on push</FieldLabel>
          <FieldDescription id={`${id}-push-hint`}>
            A push to the branch updates the instance, through a webhook you add on the git host.
          </FieldDescription>
          {fieldError("updateOnPush")}
        </FieldContent>
      </Field>
      {errors && errors.form.length > 0 && (
        <Alert variant="destructive">
          <AlertDescription>{errors.form.join(" ")}</AlertDescription>
        </Alert>
      )}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />} disabled={pending}>
          Cancel
        </DialogClose>
        <Button type="submit" disabled={!hydrated || pending}>
          {pending ? "Attaching…" : "Attach"}
        </Button>
      </DialogFooter>
    </form>
  );
}
