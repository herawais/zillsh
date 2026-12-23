"use client";

import { useRouter } from "next/navigation";
import { startTransition, useEffect, useId, useState, useTransition, type FormEvent } from "react";
import { AdminPasswordDialog } from "@/components/admin-password-dialog";
import { BackupPreview, CreatedFromBackupDialog, useBackupPreview } from "@/components/backup-source";
import { FormFooter } from "@/components/kit/form-footer";
import { FormSection } from "@/components/kit/form-section";
import { FormPage } from "@/components/kit/form-page";
import type { Crumb } from "@/components/kit/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from "@/components/ui/native-select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { useDirtyForm } from "@/hooks/use-dirty-form";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";
import type { BackupGroup } from "@/lib/backups";
import { fieldErrors } from "@/lib/field-errors";
import { countries, odooLanguages } from "@/lib/odoo-locales";

type NewInstance = components["schemas"]["NewInstanceDto"];
type Created = components["schemas"]["CreatedInstanceDto"];
type OdooVersion = NewInstance["odooVersion"];
type ServerChoice = Pick<components["schemas"]["ServerSummaryDto"], "id" | "name" | "kind">;

const odooVersions: OdooVersion[] = ["19.0", "18.0", "17.0", "16.0"];
const fields = [
  "name",
  "serverId",
  "volumeGb",
  "odooVersion",
  "backupId",
  "domain",
  "production",
  "language",
  "country",
  "demo",
] as const;
/** Where a new instance starts: a database Odoo creates, or one of the team's backups (decision 0015). */
type Source = "new" | "backup";
type FieldName = (typeof fields)[number];
type Errors = { byField: Partial<Record<FieldName, string[]>>; form: string[] };

/** The domain a name gives: `<name>.<base domain>`, or nothing without a name or a base domain. */
export function domainOf(name: string, baseDomain: string | null): string {
  return name.trim() && baseDomain ? `${name.trim()}.${baseDomain}` : "";
}

/**
 * New instance: where it starts, its name, server, Odoo version and domain, the
 * Production switch, and how Odoo creates the database. After Create instance,
 * the database's admin login, shown once; Continue opens the instance.
 *
 * Start from a backup (decision 0015): one of the team's backups, grouped by
 * instance, removed ones included, newest first, or the one `backupId` names
 * (a backup's "New instance from this backup…"). Its preview says what it
 * brings: the Odoo version, shown rather than chosen (asked for only when an
 * old backup doesn't say), its repositories at their commits with any missing
 * one marked, its settings, and for a database-only one that attachments will
 * be missing. The Database section goes: its users and data are the backup's,
 * so after Create instance no admin password is shown, only what was left out.
 *
 * Domain follows the name, as `<name>.<base domain>`, until someone types in
 * it; emptied, it follows again. While it holds what the name gives, no domain
 * is sent, and the API gives the instance that host name.
 *
 * On the cluster Zillsh runs in (decision 0017) it asks for the volume's size too.
 */
export function NewInstanceForm({
  teamId,
  breadcrumb,
  servers,
  baseDomain,
  backups = [],
  backupId,
}: {
  teamId: string;
  breadcrumb: Crumb[];
  /** The team's ready servers. */
  servers: ServerChoice[];
  baseDomain: string | null;
  /** The team's successful backups, grouped by instance, for Start from a backup. */
  backups?: BackupGroup[];
  /** The backup to start from, chosen already. */
  backupId?: string;
}) {
  return (
    <FormPage
      header={{
        breadcrumb,
        description:
          "An Odoo instance on one of the team's servers, with a new database or from one of the team's backups.",
      }}
    >
      <NewInstanceFields
        teamId={teamId}
        servers={servers}
        baseDomain={baseDomain}
        backups={backups}
        backupId={backupId}
      />
    </FormPage>
  );
}

/** The form and the admin login's dialog; below FormPage, so each visit starts them anew. */
function NewInstanceFields({
  teamId,
  servers,
  baseDomain,
  backups,
  backupId,
}: {
  teamId: string;
  servers: ServerChoice[];
  baseDomain: string | null;
  backups: BackupGroup[];
  backupId?: string;
}) {
  const router = useRouter();
  const id = useId();
  const { formRef, dirty: fieldsDirty, reset, markSaved, check } = useDirtyForm();
  const [pending, startSubmit] = useTransition();
  const [name, setName] = useState("");
  const [domain, setDomain] = useState("");
  // Whether Domain follows the name: until someone types in it, and again once it is emptied.
  const [follows, setFollows] = useState(true);
  const [production, setProduction] = useState(false);
  const [demo, setDemo] = useState(false);
  const [errors, setErrors] = useState<Errors>({ byField: {}, form: [] });
  const [created, setCreated] = useState<Created>();
  const initialSource: Source = backupId ? "backup" : "new";
  const initialBackup = backupId ?? backups[0]?.backups[0]?.id ?? "";
  const [source, setSource] = useState<Source>(initialSource);
  const [chosen, setChosen] = useState(initialBackup);
  const fromBackup = source === "backup";
  const [serverId, setServerId] = useState("");
  const server = servers.find(({ id }) => id === serverId) ?? servers[0];
  const inCluster = server?.kind === "cluster";
  const preview = useBackupPreview(teamId, fromBackup && chosen ? chosen : null);
  const known = preview?.preview;
  // The backup's Odoo version is shown, not chosen; only an old backup that doesn't say asks for it.
  const versionFromBackup = fromBackup && known?.odooVersion !== null;
  const dirty =
    !created && (fieldsDirty || production || demo || source !== initialSource || chosen !== initialBackup);

  // The name's input event compares the fields before Domain follows it: compare
  // again once it has, so a name typed and then erased leaves the form unchanged.
  // In a transition, as useDirtyForm's own listener, for the reason it gives.
  useEffect(() => startTransition(check), [domain, serverId, source, chosen, check]);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const typedName = String(form.get("name")).trim();
    const typedDomain = String(form.get("domain")).trim();
    const common = {
      name: typedName,
      serverId: String(form.get("serverId")),
      volumeGb: inCluster ? Number(form.get("volumeGb")) : undefined,
      // The domain the name gives is the API's own default: send only another.
      domain: typedDomain && typedDomain !== domainOf(typedName, baseDomain) ? typedDomain : undefined,
      production,
    };
    if (fromBackup && !known) {
      // Its preview says which version it runs and what it brings: wait for it, or for a backup at all.
      const why = !chosen ? "Pick a backup." : (preview?.error ?? "Wait until Zillsh has read the backup.");
      setErrors({ byField: { backupId: [why] }, form: [] });
      return;
    }
    // From a backup: its version, unless it doesn't say; no language, country or demo, which are the backup's
    // and which the API refuses beside backupId. The generated type requires them, as they have defaults.
    const body: NewInstance = fromBackup
      ? ({
          ...common,
          backupId: chosen,
          odooVersion: known?.odooVersion ? undefined : (form.get("odooVersion") as OdooVersion),
        } as NewInstance)
      : {
          ...common,
          odooVersion: form.get("odooVersion") as OdooVersion,
          language: String(form.get("language")),
          country: String(form.get("country")),
          demo,
        };
    setErrors({ byField: {}, form: [] });
    startSubmit(async () => {
      try {
        const { data, error, response } = await api.POST("/teams/{teamId}/instances", {
          params: { path: { teamId } },
          body,
        });
        if (response.ok && data) {
          markSaved();
          setCreated(data);
          return;
        }
        // A 409 names no field: the name, the host name, the base domain or the server.
        setErrors(
          fieldErrors(error, fields, (message) =>
            /with that name/.test(message)
              ? "name"
              : /host name|base domain/.test(message)
                ? body.domain
                  ? "domain"
                  : "name"
                : /^Server |is not ready/.test(message)
                  ? "serverId"
                  : /backup/i.test(message)
                    ? "backupId"
                    : undefined,
          ),
        );
      } catch {
        setErrors({ byField: {}, form: ["The dashboard cannot be reached. Try again."] });
      }
    });
  }

  function cancel() {
    reset();
    router.push(`/teams/${teamId}/instances`);
  }

  /**
   * Opens the new instance with the form emptied, so Back shows neither the
   * password, which is shown once, nor a form for an instance that exists.
   */
  function continueToInstance() {
    if (!created) return;
    setCreated(undefined);
    setName("");
    setDomain("");
    setFollows(true);
    setServerId("");
    setProduction(false);
    setDemo(false);
    setSource(initialSource);
    setChosen(initialBackup);
    reset();
    router.push(`/teams/${teamId}/instances/${created.instance.id}`);
  }

  const error = (field: FieldName) => errors.byField[field]?.join(" ");
  const invalid = (field: FieldName) => (error(field) ? true : undefined);
  const describedBy = (field: FieldName, hint?: string) =>
    [hint, error(field) && `${id}-${field}-error`].filter(Boolean).join(" ") || undefined;
  const fieldError = (field: FieldName) =>
    error(field) && <FieldError id={`${id}-${field}-error`}>{error(field)}</FieldError>;
  const noBackups = backups.length === 0;
  const sourceOption = (value: Source, title: string, description: string) => (
    <FieldLabel htmlFor={`${id}-from-${value}`}>
      <Field orientation="horizontal" data-disabled={value === "backup" && noBackups ? true : undefined}>
        <RadioGroupItem id={`${id}-from-${value}`} value={value} disabled={value === "backup" && noBackups} />
        <FieldContent>
          <FieldTitle>{title}</FieldTitle>
          <FieldDescription>{description}</FieldDescription>
        </FieldContent>
      </Field>
    </FieldLabel>
  );

  return (
    <>
      <form method="post" ref={formRef} onSubmit={onSubmit} className="flex flex-col gap-4">
        {errors.form.length > 0 && (
          <Alert variant="destructive">
            <AlertDescription>{errors.form.join(" ")}</AlertDescription>
          </Alert>
        )}
        <FormSection
          title="Start from"
          description="A database Odoo creates, or one of the team's backups with its code and settings."
        >
          <RadioGroup aria-label="Start from" value={source} onValueChange={(next) => setSource(next as Source)}>
            {sourceOption("new", "A new database", "Odoo creates it, with only base installed.")}
            {sourceOption(
              "backup",
              "A backup",
              noBackups
                ? "The team has no successful backup yet."
                : "Its database and filestore, its repositories at the backup's commits, and its odoo.conf and requirements.txt.",
            )}
          </RadioGroup>
          {fromBackup && (
            <>
              <Field data-invalid={invalid("backupId")}>
                <FieldLabel htmlFor={`${id}-backup`}>Backup</FieldLabel>
                <NativeSelect
                  id={`${id}-backup`}
                  value={chosen}
                  onChange={(event) => setChosen(event.target.value)}
                  aria-invalid={invalid("backupId")}
                  aria-describedby={describedBy("backupId", `${id}-backup-hint`)}
                >
                  {backups.map((group) => (
                    <NativeSelectOptGroup key={group.key} label={group.label}>
                      {group.backups.map((backup) => (
                        <NativeSelectOption key={backup.id} value={backup.id}>
                          {backup.label}
                        </NativeSelectOption>
                      ))}
                    </NativeSelectOptGroup>
                  ))}
                </NativeSelect>
                <FieldDescription id={`${id}-backup-hint`}>
                  The team&apos;s successful backups, by instance, removed ones too, newest first.
                </FieldDescription>
                {fieldError("backupId")}
              </Field>
              {preview?.error ? (
                <p role="alert" className="text-sm text-destructive">
                  {preview.error}
                </p>
              ) : known ? (
                <BackupPreview preview={known} />
              ) : (
                <p role="status" className="text-sm text-muted-foreground">
                  Reading the backup…
                </p>
              )}
            </>
          )}
        </FormSection>
        <FormSection title="Instance" description="Its name, server and Odoo version never change. Its domain can.">
          <Field data-invalid={invalid("name")}>
            <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
            <Input
              id={`${id}-name`}
              name="name"
              required
              maxLength={32}
              pattern="[a-z][a-z0-9\-]{0,30}[a-z0-9]"
              autoComplete="off"
              spellCheck={false}
              placeholder="shop"
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                if (follows) setDomain(domainOf(event.target.value, baseDomain));
              }}
              aria-invalid={invalid("name")}
              aria-describedby={describedBy("name", `${id}-name-hint`)}
            />
            <FieldDescription id={`${id}-name-hint`}>
              2 to 32 lowercase letters, digits and -, starting with a letter.
            </FieldDescription>
            {fieldError("name")}
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field data-invalid={invalid("serverId")}>
              <FieldLabel htmlFor={`${id}-server`}>Server</FieldLabel>
              <NativeSelect
                id={`${id}-server`}
                name="serverId"
                required
                value={server?.id ?? ""}
                onChange={(event) => setServerId(event.target.value)}
                aria-invalid={invalid("serverId")}
                aria-describedby={describedBy("serverId", `${id}-server-hint`)}
              >
                {servers.map((server) => (
                  <NativeSelectOption key={server.id} value={server.id}>
                    {server.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <FieldDescription id={`${id}-server-hint`}>
                {inCluster
                  ? "The cluster Zillsh runs in, a preview."
                  : fromBackup && servers.some(({ kind }) => kind === "cluster")
                    ? "The team's ready servers. A backup made in the cluster needs Postgres 18, which Ubuntu 26.04 has."
                    : "The team's ready servers."}
              </FieldDescription>
              {fieldError("serverId")}
            </Field>
            <Field data-invalid={invalid("odooVersion")}>
              <FieldLabel htmlFor={`${id}-odoo`}>Odoo version</FieldLabel>
              {versionFromBackup ? (
                // Shown, not chosen: the backup's database runs on its own version.
                <Input
                  id={`${id}-odoo`}
                  readOnly
                  value={known?.odooVersion ?? ""}
                  placeholder="The backup's"
                  aria-invalid={invalid("odooVersion")}
                  aria-describedby={describedBy("odooVersion", `${id}-odoo-hint`)}
                />
              ) : (
                <NativeSelect
                  id={`${id}-odoo`}
                  name="odooVersion"
                  defaultValue={fromBackup ? "" : "19.0"}
                  required={fromBackup}
                  aria-invalid={invalid("odooVersion")}
                  aria-describedby={describedBy("odooVersion", fromBackup ? `${id}-odoo-hint` : undefined)}
                >
                  {fromBackup && (
                    <NativeSelectOption value="" disabled>
                      Pick one
                    </NativeSelectOption>
                  )}
                  {odooVersions.map((version) => (
                    <NativeSelectOption key={version} value={version}>
                      {version}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              )}
              {fromBackup && (
                <FieldDescription id={`${id}-odoo-hint`}>
                  {versionFromBackup
                    ? "The backup's."
                    : "The backup doesn't say: pick the one it ran. Its run checks it against the database."}
                </FieldDescription>
              )}
              {fieldError("odooVersion")}
            </Field>
          </div>
          {inCluster && (
            <Field data-invalid={invalid("volumeGb")}>
              <FieldLabel htmlFor={`${id}-volume`}>Volume size, in GB</FieldLabel>
              <Input
                id={`${id}-volume`}
                name="volumeGb"
                type="number"
                min={1}
                max={1000}
                defaultValue={10}
                required
                aria-invalid={invalid("volumeGb")}
                aria-describedby={describedBy("volumeGb", `${id}-volume-hint`)}
              />
              <FieldDescription id={`${id}-volume-hint`}>
                For its filestore, its sessions and its last two releases, about 0.3 GB each. A restore or a copy
                needs room for a second filestore. It can&apos;t be changed later.
              </FieldDescription>
              {fieldError("volumeGb")}
            </Field>
          )}
          <Field data-invalid={invalid("domain")}>
            <FieldLabel htmlFor={`${id}-domain`}>Domain</FieldLabel>
            <Input
              id={`${id}-domain`}
              name="domain"
              required={!baseDomain}
              maxLength={253}
              autoComplete="off"
              spellCheck={false}
              // Emptied, it shows what it follows: the name's domain once a name is typed.
              placeholder={domainOf(name, baseDomain) || "shop.example.com"}
              className="font-mono"
              value={domain}
              onChange={(event) => {
                setDomain(event.target.value);
                setFollows(!event.target.value.trim());
              }}
              aria-invalid={invalid("domain")}
              aria-describedby={describedBy("domain", `${id}-domain-hint`)}
            />
            <FieldDescription id={`${id}-domain-hint`}>
              {baseDomain ? (
                <>
                  Filled from the name, as{" "}
                  <span className="font-mono">
                    {"<name>"}.{baseDomain}
                  </span>
                  . Change it to use another domain.
                </>
              ) : (
                "Enter a domain: this team has no base domain. An owner or admin can set one in Team settings."
              )}
            </FieldDescription>
            {fieldError("domain")}
          </Field>
        </FormSection>
        <FormSection title="Production" description="An owner can switch it later, from the instance's Settings.">
          <Field orientation="horizontal" data-invalid={invalid("production")}>
            <Switch
              id={`${id}-production`}
              checked={production}
              onCheckedChange={setProduction}
              aria-describedby={describedBy(
                "production",
                fromBackup ? `${id}-production-hint ${id}-production-backup` : `${id}-production-hint`,
              )}
            />
            <FieldContent>
              <FieldLabel htmlFor={`${id}-production`}>Production</FieldLabel>
              <FieldDescription id={`${id}-production-hint`}>
                {inCluster
                  ? "On: mail is sent, a backup runs daily and the stricter rules apply. Off: it can't send any mail and no backups are scheduled."
                  : "On: mail is sent, a backup runs daily and the stricter rules apply. Off: mail is caught and no backups are scheduled."}
              </FieldDescription>
              {fromBackup && (
                <FieldDescription id={`${id}-production-backup`}>
                  From a backup, off: Odoo neutralizes the copy, its scheduled actions and outgoing mail off
                  {inCluster ? "" : ", and its mail is caught"}. On: its database stays as it was backed up, to move or recover production.
                </FieldDescription>
              )}
              {fieldError("production")}
            </FieldContent>
          </Field>
        </FormSection>
        {/* From a backup, its users and data are the backup's: nothing to create. */}
        {!fromBackup && (
          <FormSection
            title="Database"
            description="Odoo creates it with only base installed. Install the rest from Odoo's Apps."
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <Field data-invalid={invalid("language")}>
                <FieldLabel htmlFor={`${id}-language`}>Language</FieldLabel>
                <NativeSelect
                  id={`${id}-language`}
                  name="language"
                  defaultValue="en_US"
                  aria-invalid={invalid("language")}
                  aria-describedby={describedBy("language")}
                >
                  {odooLanguages.map(([code, label]) => (
                    <NativeSelectOption key={code} value={code}>
                      {label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                {fieldError("language")}
              </Field>
              <Field data-invalid={invalid("country")}>
                <FieldLabel htmlFor={`${id}-country`}>Country</FieldLabel>
                <NativeSelect
                  id={`${id}-country`}
                  name="country"
                  defaultValue=""
                  aria-invalid={invalid("country")}
                  aria-describedby={describedBy("country", `${id}-country-hint`)}
                >
                  <NativeSelectOption value="">None</NativeSelectOption>
                  {countries.map(([code, label]) => (
                    <NativeSelectOption key={code} value={code}>
                      {label}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
                <FieldDescription id={`${id}-country-hint`}>Optional: the main company&apos;s country.</FieldDescription>
                {fieldError("country")}
              </Field>
            </div>
            <Field orientation="horizontal" data-invalid={invalid("demo")}>
              <Checkbox
                id={`${id}-demo`}
                checked={demo}
                onCheckedChange={setDemo}
                aria-describedby={describedBy("demo", `${id}-demo-hint`)}
              />
              <FieldContent>
                <FieldLabel htmlFor={`${id}-demo`}>Demo data</FieldLabel>
                <FieldDescription id={`${id}-demo-hint`}>Load Odoo&apos;s demo data into the new database.</FieldDescription>
                {fieldError("demo")}
              </FieldContent>
            </Field>
          </FormSection>
        )}
        <FormFooter
          dirty={dirty}
          saving={pending}
          onCancel={cancel}
          submitLabel="Create instance"
          savingLabel="Creating…"
        />
      </form>
      <AdminPasswordDialog
        instanceName={created?.instance.name ?? ""}
        password={created?.adminPassword ?? null}
        onContinue={continueToInstance}
      />
      <CreatedFromBackupDialog
        created={
          created && created.update.database === "restore"
            ? { name: created.instance.name, missing: created.missingRepositories }
            : null
        }
        onContinue={continueToInstance}
      />
    </>
  );
}
