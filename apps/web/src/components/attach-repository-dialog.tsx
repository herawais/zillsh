"use client";

import { useRouter } from "next/navigation";
import { useId, useRef, useState, useTransition, type FormEvent } from "react";
import { BranchField, pickBranch, useBranchListing } from "@/components/branch-field";
import { CopyField } from "@/components/copy-field";
import { AddSubmoduleKeyDialog, SubmoduleKeyChoice, type SubmoduleKey } from "@/components/submodule-keys";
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
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel, FieldTitle } from "@/components/ui/field";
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

/** An HTTPS repository, which Zillsh lists before it is attached; any other is SSH, listed with its deploy key. */
export const isHttps = (url: string) => /^https:\/\/\S+$/i.test(url.trim());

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
        <p className="text-xs text-muted-foreground">
          Add it to the repository as a read-only deploy key (GitHub: Settings → Deploy keys).
        </p>
      </div>
      {webhook && (
        <div className="grid gap-3">
          <CopyField label="Webhook URL" value={repository.webhookUrl} />
          {repository.webhookSecret && <CopyField label="Webhook secret" value={repository.webhookSecret} />}
          <p className="text-xs text-muted-foreground">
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
 *
 * The branch is a list of the repository's branches once Zillsh can read them,
 * its default picked: an HTTPS repository's as soon as its URL is typed, an SSH
 * one's after attaching, when "I've added it" says its deploy key is on it. A
 * branch picked there is saved before Deploy it (or Later), which queues
 * nothing before the first deploy. Typing a name works whenever the list can't
 * load, under its message.
 *
 * While the team has submodule keys, the first view also asks which the
 * repository uses: none by default (decision 0018).
 */
export function AttachRepositoryDialog({
  teamId,
  instance,
  hasEnterprise,
  submoduleKeys,
  open,
  onOpenChange,
}: {
  teamId: string;
  instance: Instance;
  /** An instance has one Enterprise repository at most. */
  hasEnterprise: boolean;
  /** The team's, to choose from. */
  submoduleKeys: SubmoduleKey[];
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const [attached, setAttached] = useState<Repository>();
  const [busy, setBusy] = useState(false);
  const deploy = useUpdateNow(teamId, instance);

  function reset() {
    setAttached(undefined);
    deploy.clearError();
    onOpenChange(false);
  }
  const close = () => !deploy.pending && !busy && reset();

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
        <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-lg" showCloseButton={false}>
          {attached ? (
            <AccessStep
              key={attached.id}
              teamId={teamId}
              instance={instance}
              attached={attached}
              deploy={deploy}
              onBusy={setBusy}
              onDone={reset}
            />
          ) : (
            // Mounted only while open: every opening starts from a blank form.
            open && (
              <AttachForm
                teamId={teamId}
                instance={instance}
                hasEnterprise={hasEnterprise}
                submoduleKeys={submoduleKeys}
                onAttached={setAttached}
              />
            )
          )}
        </DialogContent>
      </Dialog>
      {deploy.dialog}
    </>
  );
}

/**
 * The second view: the deploy key (and webhook) to add, and for an SSH Addons
 * repository, "I've added it", which lists its branches with the attached one
 * picked, or the default when it has no such branch. Deploy it and Later save a
 * branch picked here first; an update deploys it.
 */
function AccessStep({
  teamId,
  instance,
  attached,
  deploy,
  onBusy,
  onDone,
}: {
  teamId: string;
  instance: Instance;
  attached: Repository;
  deploy: ReturnType<typeof useUpdateNow>;
  /** True while a branch is being saved, so the dialog doesn't close under it. */
  onBusy(busy: boolean): void;
  onDone(): void;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const id = useId();
  const ssh = attached.kind === "addons" && !isHttps(attached.url);
  const branches = useBranchListing();
  const [saved, setSaved] = useState(attached.branch);
  const [picked, setPicked] = useState(attached.branch);
  const [branchError, setBranchError] = useState<string>();
  const [saving, startSaving] = useTransition();
  const path = { teamId, instanceId: instance.id, repositoryId: attached.id };
  const pending = saving || deploy.pending;
  const listing = branches.listing.state === "loading";

  async function listBranches() {
    setBranchError(undefined);
    const listed = await branches.load(() =>
      api.GET("/teams/{teamId}/instances/{instanceId}/repositories/{repositoryId}/branches", { params: { path } }),
    );
    if (listed) setPicked(pickBranch(listed, saved));
  }

  /** Saves the branch picked; false when the API refused it. */
  async function saveBranch(branch: string): Promise<boolean> {
    try {
      const { data, error, response } = await api.PATCH(
        "/teams/{teamId}/instances/{instanceId}/repositories/{repositoryId}",
        { params: { path }, body: { branch } },
      );
      if (!response.ok || !data) {
        const { byField, form } = fieldErrors(error, ["branch"] as const);
        setBranchError([...(byField.branch ?? []), ...form].join(" "));
        return false;
      }
      setSaved(data.repository.branch);
      router.refresh();
      return true;
    } catch {
      setBranchError("The dashboard cannot be reached. Try again.");
      return false;
    }
  }

  /** Saves the branch picked if it changed, then `then`: the deploy, or closing. */
  function afterSaving(then: () => void) {
    const branch = picked.trim();
    if (!ssh || branch === saved) return then();
    setBranchError(undefined);
    onBusy(true);
    startSaving(async () => {
      const ok = await saveBranch(branch);
      onBusy(false);
      if (ok) then();
    });
  }

  return (
    <div className="grid gap-4">
      <DialogHeader>
        <DialogTitle>Give Zillsh access to {attached.name}</DialogTitle>
        <DialogDescription>
          {attached.name} is attached. Nothing changes on the server until it is deployed: add the key
          {attached.updateOnPush ? " and the webhook" : ""} first.
        </DialogDescription>
      </DialogHeader>
      <RepositoryAccess repository={attached} webhook={attached.updateOnPush} />
      {ssh && (
        <div className="grid gap-3">
          <div className="flex items-center gap-3">
            <Button type="button" variant="outline" disabled={!hydrated || listing || pending} onClick={listBranches}>
              {listing ? "Listing branches…" : "I've added it"}
            </Button>
            <p className="text-xs text-muted-foreground">With the key on the repository, Zillsh lists its branches.</p>
          </div>
          <BranchField
            id={`${id}-branch`}
            listing={branches.listing}
            value={picked}
            onChange={(branch) => {
              setPicked(branch);
              setBranchError(undefined);
            }}
            onTypeInstead={branches.typeInstead}
            error={branchError}
            help={picked.trim() !== saved ? `Deploy it, or Later, saves ${picked.trim() || "it"} as the branch first.` : undefined}
          />
        </div>
      )}
      {deploy.error && (
        <p role="alert" className="text-sm text-destructive">
          {deploy.error}
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" disabled={pending} onClick={() => afterSaving(onDone)}>
          Later
        </Button>
        <Button
          type="button"
          disabled={!hydrated || pending}
          onClick={() => afterSaving(() => deploy.start("none", onDone))}
        >
          {deploy.pending ? "Deploying…" : saving ? "Saving…" : "Deploy it"}
        </Button>
      </DialogFooter>
    </div>
  );
}

function AttachForm({
  teamId,
  instance,
  hasEnterprise,
  submoduleKeys,
  onAttached,
}: {
  teamId: string;
  instance: Instance;
  hasEnterprise: boolean;
  submoduleKeys: SubmoduleKey[];
  onAttached(repository: Repository): void;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const id = useId();
  const [kind, setKind] = useState<Kind>("addons");
  const [url, setUrl] = useState("");
  const [branch, setBranch] = useState("main");
  // Typed by the user, so a list that arrives keeps it when it has it.
  const branchTyped = useRef(false);
  const branches = useBranchListing();
  // Production defaults to Update on push off; so does Odoo's repository, whose webhooks only Odoo sets.
  const [updateOnPush, setUpdateOnPush] = useState(!instance.production);
  const [keyIds, setKeyIds] = useState<string[]>([]);
  const [addingKey, setAddingKey] = useState(false);
  const [errors, setErrors] = useState<ReturnType<typeof fieldErrors<FieldName>>>();
  const [pending, startTransition] = useTransition();
  const enterprise = kind === "enterprise";

  /** An HTTPS Addons repository lists its branches once its URL is typed (on leaving the field). */
  async function listBranches() {
    if (kind !== "addons" || !isHttps(url)) return;
    const listed = await branches.load(() =>
      api.GET("/teams/{teamId}/instances/{instanceId}/repositories/branches", {
        params: { path: { teamId, instanceId: instance.id }, query: { url: url.trim() } },
      }),
    );
    if (listed) setBranch((current) => pickBranch(listed, branchTyped.current ? current.trim() : undefined));
  }

  function chooseKind(next: Kind) {
    setKind(next);
    setErrors(undefined);
    branches.clear();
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
          body: {
            kind,
            url: url.trim(),
            branch: enterprise ? instance.odooVersion : branch.trim(),
            updateOnPush,
            ...(keyIds.length > 0 ? { submoduleKeyIds: keyIds } : {}),
          },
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
    <>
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
            onChange={(event) => {
              setUrl(event.target.value);
              branches.clear();
            }}
            onBlur={listBranches}
            aria-invalid={invalid("url")}
            aria-describedby={describedBy("url", `${id}-url-hint`)}
          />
          <FieldDescription id={`${id}-url-hint`}>
            SSH, to use the deploy key; HTTPS works for public repositories.
          </FieldDescription>
          {fieldError("url")}
        </Field>
        <BranchField
          id={`${id}-branch`}
          listing={branches.listing}
          value={enterprise ? instance.odooVersion : branch}
          readOnly={enterprise}
          onChange={(next) => {
            branchTyped.current = true;
            setBranch(next);
          }}
          onTypeInstead={branches.typeInstead}
          error={errors?.byField.branch?.join(" ")}
          hint={
            enterprise
              ? "Locked to the instance's Odoo version."
              : url.trim() && !isHttps(url)
                ? "Zillsh lists the branches of an SSH repository once its deploy key is added, after Attach."
                : undefined
          }
        />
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
        <SubmoduleKeyChoice
          submoduleKeys={submoduleKeys}
          value={keyIds}
          onChange={setKeyIds}
          onAdd={() => setAddingKey(true)}
        />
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
      <AddSubmoduleKeyDialog
        teamId={teamId}
        open={addingKey}
        onOpenChange={setAddingKey}
        onAdded={(key) => setKeyIds((ids) => [...ids, key.id])}
      />
    </>
  );
}
