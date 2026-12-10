"use client";

import { CircleCheck, CircleX, Info, LoaderCircle } from "lucide-react";
import { Fragment, useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { CustomParameters, ParameterValues, type ParameterRow } from "@/components/custom-parameters";
import { ConfirmDialog } from "@/components/kit/confirm-dialog";
import { FormFooter } from "@/components/kit/form-footer";
import { FormSection } from "@/components/kit/form-section";
import { useLiveEvents } from "@/components/live/use-live-events";
import { LogPanel } from "@/components/log-panel";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { useDirtyForm } from "@/hooks/use-dirty-form";
import { api } from "@/lib/api/client";
import { apiErrorMessage } from "@/lib/api/error-message";
import type { components } from "@/lib/api/schema";
import { formatBytes, formatMoment } from "@/lib/format";
import {
  formFromOptions,
  isSmtp,
  logLevels,
  odooDefault,
  odooFields,
  optionsFromForm,
  packagesFromText,
  parameterProblems,
  runError,
  settingsErrorsOf,
  type InstanceSettings,
  type SettingsErrors,
} from "@/lib/instance-settings";
import { cn } from "@/lib/utils";

type Instance = Pick<
  components["schemas"]["InstanceDetailDto"],
  "id" | "serverId" | "branch" | "stage" | "memoryLimit" | "odooVersion"
>;
type Section = "odoo" | "packages";
type Body = { odooOptions: Record<string, string>; pythonPackages: string[] };
/** What a save did: queued a run, found nothing changed, or was refused (the form shows why). */
type Outcome = "queued" | "unchanged" | "refused";
type Save = (from: Section, body: Body, lines: number[]) => Promise<Outcome>;
/** The last save's answer, for the section that saved; field errors go wherever they belong. */
type Result = { from: Section; errors?: SettingsErrors; message?: string; unchanged?: boolean };

const RESTARTS = "Saving restarts the instance, so open sessions reconnect.";

/**
 * The Settings tab's "Odoo configuration" and "Python packages" (T-061's
 * settings). Each section saves the full settings, with the other section's
 * stored values. While a change applies, both are read-only and the run's log is
 * a click away; the page follows the team's live events, so the outcome shows
 * without a reload. A failed run shows why, above the settings the instance kept.
 * Without `canEdit` the values show without inputs, with `readOnlyReason`.
 */
export function InstanceConfiguration({
  teamId,
  instance,
  canEdit,
  readOnlyReason,
  initial,
}: {
  teamId: string;
  instance: Instance;
  canEdit: boolean;
  readOnlyReason: string;
  initial: InstanceSettings;
}) {
  const [settings, setSettings] = useState(initial);
  const [result, setResult] = useState<Result>();
  const [logOpen, setLogOpen] = useState(false);
  // Cancel puts a section's form back as it was: a new key mounts it afresh.
  const [cancelled, setCancelled] = useState({ odoo: 0, packages: 0 });
  const requests = useRef(0);
  const instanceId = instance.id;

  const refetch = useCallback(async () => {
    const request = ++requests.current;
    const { data } = await api
      .GET("/teams/{teamId}/instances/{instanceId}/settings", { params: { path: { teamId, instanceId } } })
      .catch(() => ({ data: undefined }));
    if (data && request === requests.current) setSettings(data);
  }, [teamId, instanceId]);

  // Read again when shown (a hidden tab's page hears no events), on the instance's
  // `changed` (a save, a run's end) and after a reconnect.
  useEffect(() => {
    const first = setTimeout(refetch);
    return () => clearTimeout(first);
  }, [refetch]);
  useLiveEvents((event) => {
    if (event.type === "reset" || (event.type === "changed" && event.kind === "instance" && event.id === instanceId)) {
      void refetch();
    }
  });

  const { pending, lastRun } = settings;
  const failed = pending === null && lastRun?.status === "failed";
  const log = useRunLog(teamId, instance.serverId, lastRun?.id, logOpen || failed);

  // Should the end of the run go unheard, the log that saw it end reads again.
  const ended = !!pending && log?.done === true && log.id === pending.runId;
  useEffect(() => {
    if (!ended) return;
    const again = setTimeout(refetch, 500);
    return () => clearTimeout(again);
  }, [ended, refetch]);

  const save: Save = async (from, body, lines) => {
    setResult(undefined);
    try {
      const { data, error, response } = await api.PUT("/teams/{teamId}/instances/{instanceId}/settings", {
        params: { path: { teamId, instanceId } },
        body,
      });
      if (response.ok && data) {
        requests.current++; // a read still on its way is older than this answer
        setSettings(data);
        if (response.status === 200) {
          setResult({ from, unchanged: true });
          return "unchanged";
        }
        setLogOpen(false);
        return "queued";
      }
      const errors = response.status === 400 ? settingsErrorsOf(error, lines) : null;
      setResult(errors ? { from, errors } : { from, message: apiErrorMessage(error) });
    } catch {
      setResult({ from, message: "The dashboard cannot be reached. Try again." });
    }
    return "refused";
  };

  const cancel = (section: Section) => {
    setCancelled((previous) => ({ ...previous, [section]: previous[section] + 1 }));
    setResult(undefined);
  };

  // While a change applies, the sections show what is being applied.
  const shown = pending ?? settings;
  const editable = canEdit && !pending;
  const note = pending ? <ApplyingNote /> : <p className="text-muted-foreground">{readOnlyReason}</p>;

  return (
    <>
      <RunStatus settings={settings} log={log} logOpen={logOpen} onToggleLog={() => setLogOpen((open) => !open)} />
      {editable ? (
        <OdooOptionsForm
          key={`${cancelled.odoo} ${JSON.stringify(settings.odooOptions)}`}
          instance={instance}
          settings={settings}
          result={result}
          onSave={save}
          onCancel={() => cancel("odoo")}
        />
      ) : (
        <OdooOptionsView instance={instance} options={shown.odooOptions} footer={note} />
      )}
      {editable ? (
        <PackagesForm
          key={`${cancelled.packages} ${JSON.stringify(settings.pythonPackages)}`}
          instance={instance}
          settings={settings}
          result={result}
          onSave={save}
          onCancel={() => cancel("packages")}
        />
      ) : (
        <PackagesView requirements={settings.requirements} packages={shown.pythonPackages} footer={note} />
      )}
    </>
  );
}

/** The latest settings run's log, read once and then followed every second until the run ends (docs/api/logs.md). */
function useRunLog(teamId: string, serverId: string, runId: string | undefined, enabled: boolean) {
  const [run, setRun] = useState<{ id: string; log: string; done: boolean }>();
  useEffect(() => {
    if (!enabled || !runId) return;
    let stopped = false;
    void (async () => {
      let log = "";
      let offset = 0;
      // One request at a time, so a part of the log never arrives twice.
      while (!stopped) {
        const { data } = await api
          .GET("/teams/{teamId}/servers/{serverId}/runs/{runId}", {
            params: { path: { teamId, serverId, runId }, query: { logOffset: offset } },
          })
          .catch(() => ({ data: undefined })); // a missed read is retried by the next
        if (stopped) return;
        if (data) {
          log += data.log;
          offset = data.logLength;
          const done = data.status === "success" || data.status === "failed";
          setRun({ id: runId, log, done });
          if (done) return;
        }
        await new Promise((resolve) => setTimeout(resolve, 1000));
      }
    })();
    return () => {
      stopped = true;
    };
  }, [teamId, serverId, runId, enabled]);
  return run?.id === runId ? run : undefined;
}

/**
 * The latest settings run, above both sections: applying (with its log a click
 * away), failed (why, and that the previous settings were kept), or applied.
 */
function RunStatus({
  settings,
  log,
  logOpen,
  onToggleLog,
}: {
  settings: InstanceSettings;
  log: { log: string; done: boolean } | undefined;
  logOpen: boolean;
  onToggleLog(): void;
}) {
  const run = settings.lastRun;
  if (!run) return null;
  const state = settings.pending ? "applying" : run.status === "failed" ? "failed" : run.status === "success" ? "applied" : null;
  if (!state) return null;
  const error = state === "failed" && log?.done ? runError(log.log) : null;

  const words = {
    applying: {
      icon: <LoaderCircle aria-hidden className="mt-0.5 size-4 shrink-0 animate-spin text-status-warning" />,
      title: "Applying…",
      text: "Zillsh installs the packages and restarts Odoo with the new settings; open sessions reconnect. This page shows the outcome.",
    },
    failed: {
      icon: <CircleX aria-hidden className="mt-0.5 size-4 shrink-0 text-destructive" />,
      title: "The last change failed",
      text: "The instance kept its previous settings, shown below.",
    },
    applied: {
      icon: <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-status-good" />,
      title: "Settings applied",
      text: run.finishedAt ? formatMoment(run.finishedAt) : "",
    },
  }[state];

  return (
    <section
      aria-label="Settings change"
      className={cn("flex flex-col gap-3 rounded-xl border bg-card p-5", state === "failed" && "border-destructive/40")}
    >
      <div className="flex flex-wrap items-start gap-3">
        <div role={state === "failed" ? "alert" : "status"} className="flex flex-[1_1_320px] gap-2.5">
          {words.icon}
          <div className="flex flex-col gap-0.5">
            <span className={cn("font-semibold", state === "failed" && "text-destructive")}>{words.title}</span>
            <span className="text-[13px] text-muted-foreground">{words.text}</span>
          </div>
        </div>
        <Button type="button" variant="outline" className="h-9 px-3.5 font-semibold" aria-expanded={logOpen} onClick={onToggleLog}>
          {logOpen ? "Hide log" : "View log"}
        </Button>
      </div>
      {error && (
        <pre
          aria-label="Why it failed"
          className="max-h-60 overflow-auto rounded-lg bg-status-critical-surface p-3 font-mono text-xs whitespace-pre-wrap text-status-critical-text"
        >
          {error.task && `${error.task}\n`}
          {error.message}
        </pre>
      )}
      {logOpen && <LogPanel log={log?.log ?? ""} label="Settings run log" empty={log ? "Waiting for output…" : "Loading the log…"} />}
    </section>
  );
}

/** Under a section while its settings are read-only because a change applies. */
function ApplyingNote() {
  return (
    <p className="flex items-center gap-2 text-muted-foreground">
      <LoaderCircle aria-hidden className="size-4 animate-spin" />
      Applying… These settings can be changed again once it is done.
    </p>
  );
}

const odooDescription = (
  <>
    Options for the instance&apos;s <span className="font-mono">odoo.conf</span>. An empty field keeps Odoo&apos;s
    default, shown in it. {RESTARTS}
  </>
);

/** The stored options split for the form: those it edits, and the `smtp_*` it must send back unchanged. */
function splitOptions(options: Record<string, string>, catchesMail: boolean) {
  const editable: Record<string, string> = {};
  const locked: Record<string, string> = {};
  for (const [name, value] of Object.entries(options)) (catchesMail && isSmtp(name) ? locked : editable)[name] = value;
  return { editable, locked };
}

/** The errors of options that have no field or row to show them on. */
function unplacedErrors(errors: SettingsErrors | undefined, placed: string[]) {
  if (!errors) return [];
  return [
    ...errors.odoo,
    ...Object.entries(errors.options)
      .filter(([name]) => !placed.includes(name))
      .flatMap(([, messages]) => messages),
  ];
}

function OdooOptionsForm({
  instance,
  settings,
  result,
  onSave,
  onCancel,
}: {
  instance: Instance;
  settings: InstanceSettings;
  result: Result | undefined;
  onSave: Save;
  onCancel(): void;
}) {
  const id = useId();
  const { formRef, dirty, markSaved, check } = useDirtyForm();
  const catchesMail = instance.stage !== "production";
  const [{ fields, editable, locked }] = useState(() => {
    const split = splitOptions(settings.odooOptions, catchesMail);
    return { ...formFromOptions(split.editable), ...split };
  });
  const [rows, setRows] = useState<ParameterRow[]>(() =>
    formFromOptions(editable).parameters.map((parameter, index) => ({ ...parameter, key: index + 1 })),
  );
  const [workers, setWorkers] = useState(fields.workers);
  const [hardMb, setHardMb] = useState(fields.limit_memory_hard);
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState<Body>();
  const problems = parameterProblems(rows);
  const errors = result?.errors;
  const errorsOf = (name: string) => errors?.options[name] ?? [];

  // A row added or removed fires no input event.
  useEffect(check, [rows, check]);

  async function send(body: Body) {
    setSaving(true);
    const outcome = await onSave("odoo", body, settings.pythonPackages.map((_, index) => index + 1));
    setSaving(false);
    if (outcome === "unchanged") markSaved();
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (problems.some(Boolean)) return; // each is shown on its row
    const data = new FormData(event.currentTarget);
    const typed = Object.fromEntries(odooFields.map((field) => [field.name, String(data.get(field.name) ?? "")]));
    const body = {
      odooOptions: { ...optionsFromForm(typed, rows, editable), ...locked },
      pythonPackages: settings.pythonPackages,
    };
    if (instance.stage === "production") setConfirming(body);
    else void send(body);
  }

  const workerCount = Number(workers);
  const hard = Number(hardMb.trim() || odooDefault("limit_memory_hard", instance.odooVersion));
  const limitMb = instance.memoryLimit / (1024 * 1024);
  // Under the first row, beside the workers it is about.
  const workersHint = workerCount > 0 && Number.isFinite(hard) && (
    <p id={`${id}-workers-hint`} className="flex gap-2 rounded-lg bg-muted px-3 py-2.5 text-[13px] sm:col-span-2">
      <Info aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
      <span>
        Each worker can use up to the hard memory limit, {hard} MB, before Odoo stops it, and all of them share the
        instance&apos;s memory limit of {formatBytes(instance.memoryLimit)}. {workerCount}{" "}
        {workerCount === 1 ? "worker" : "workers"} × {hard} MB is {workerCount * hard} MB
        {workerCount * hard > limitMb ? ": more than that limit, so lower the workers or the hard memory limit." : ", within it."}
      </span>
    </p>
  );
  const placed = [...odooFields.map((field) => field.name), ...rows.map((row) => row.name.trim()), ...Object.keys(locked)];
  const general = [...unplacedErrors(errors, placed), ...(result?.from === "odoo" && result.message ? [result.message] : [])];

  return (
    <>
      <form method="post" ref={formRef} onSubmit={onSubmit} className="flex flex-col gap-2.5">
        <FormSection title="Odoo configuration" description={odooDescription}>
          {general.length > 0 && (
            <Alert variant="destructive">
              <AlertDescription>{general.join(" ")}</AlertDescription>
            </Alert>
          )}
          {result?.from === "odoo" && result.unchanged && !dirty && (
            <Alert>
              <AlertDescription>Nothing changed, so nothing was applied.</AlertDescription>
            </Alert>
          )}
          <div className="grid gap-[18px] sm:grid-cols-2">
            {odooFields.map((field) => {
              const fieldErrors = errorsOf(field.name);
              const describedBy = [
                `${id}-${field.name}-help`,
                fieldErrors.length > 0 && `${id}-${field.name}-error`,
                field.name === "workers" && workerCount > 0 && `${id}-workers-hint`,
              ]
                .filter(Boolean)
                .join(" ");
              const common = {
                id: `${id}-${field.name}`,
                name: field.name,
                defaultValue: fields[field.name],
                "aria-describedby": describedBy,
                "aria-invalid": fieldErrors.length > 0 || undefined,
              };
              const placeholder = odooDefault(field.name, instance.odooVersion);
              return (
                <Fragment key={field.name}>
                  <Field
                    data-invalid={fieldErrors.length > 0 || undefined}
                    className={cn(field.kind === "text" && "sm:col-span-2")}
                  >
                    <FieldLabel htmlFor={common.id}>{field.label}</FieldLabel>
                    {field.kind === "level" ? (
                      <NativeSelect {...common} className="w-full">
                        <NativeSelectOption value="">{placeholder} (Odoo&apos;s default)</NativeSelectOption>
                        {logLevels.map((level) => (
                          <NativeSelectOption key={level} value={level}>
                            {level}
                          </NativeSelectOption>
                        ))}
                      </NativeSelect>
                    ) : field.kind === "text" ? (
                      <Input {...common} placeholder={placeholder} className="font-mono" spellCheck={false} autoComplete="off" />
                    ) : (
                      <Input
                        {...common}
                        type="number"
                        min={0}
                        step={field.kind === "memory" ? "any" : 1}
                        inputMode={field.kind === "memory" ? "decimal" : "numeric"}
                        placeholder={placeholder}
                        onChange={
                          field.name === "workers"
                            ? (event) => setWorkers(event.target.value)
                            : field.name === "limit_memory_hard"
                              ? (event) => setHardMb(event.target.value)
                              : undefined
                        }
                      />
                    )}
                    <FieldDescription id={`${id}-${field.name}-help`}>
                      <span className="font-mono text-[13px]">{field.name}</span>. {field.help}
                    </FieldDescription>
                    {fieldErrors.length > 0 && (
                      <FieldError id={`${id}-${field.name}-error`} errors={fieldErrors.map((message) => ({ message }))} />
                    )}
                  </Field>
                  {field.name === "max_cron_threads" && workersHint}
                </Fragment>
              );
            })}
          </div>
          <CustomParameters
            rows={rows}
            onChange={setRows}
            locked={Object.entries(locked).map(([name, value]) => ({ name, value }))}
            problems={problems}
            errorsOf={errorsOf}
            catchesMail={catchesMail}
          />
        </FormSection>
        <FormFooter dirty={dirty} saving={saving} onCancel={onCancel} submitLabel="Save and restart" />
      </form>
      <ConfirmDialog
        open={confirming !== undefined}
        onOpenChange={(open) => !open && setConfirming(undefined)}
        title={`Restart ${instance.branch} with the new settings?`}
        description={`${instance.branch} is production. Saving restarts its Odoo, so open sessions reconnect. If it does not start with the new settings, the previous ones come back.`}
        confirmLabel="Save and restart"
        onConfirm={async () => {
          if (confirming) await send(confirming);
        }}
      />
    </>
  );
}

/** The options to read: each field's value or Odoo's default, then the custom parameters. */
function OdooOptionsView({
  instance,
  options,
  footer,
}: {
  instance: Instance;
  options: Record<string, string>;
  footer: ReactNode;
}) {
  const { fields, parameters } = formFromOptions(options);
  return (
    <div className="flex flex-col gap-2.5">
      <FormSection title="Odoo configuration" description={odooDescription}>
        <dl className="grid gap-[18px] sm:grid-cols-2">
          {odooFields.map((field) => (
            <div key={field.name} className={cn("flex flex-col gap-0.5", field.kind === "text" && "sm:col-span-2")}>
              <dt className="text-sm font-medium">{field.label}</dt>
              <dd className="font-mono text-[13px]">
                {fields[field.name] || (
                  <span className="text-muted-foreground">
                    {odooDefault(field.name, instance.odooVersion)} <span className="font-sans">(Odoo&apos;s default)</span>
                  </span>
                )}
              </dd>
            </div>
          ))}
        </dl>
        <ParameterValues parameters={parameters} />
      </FormSection>
      {footer}
    </div>
  );
}

const packagesDescription = (
  <>Installed in the instance&apos;s Python environment, beside Odoo&apos;s and the repository&apos;s. {RESTARTS}</>
);

/** The repository's requirements.txt from the last deploy, as text. */
function Requirements({ requirements }: { requirements: string | null }) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2">
      <span id={id} className="text-sm font-medium">
        The repository&apos;s requirements.txt
      </span>
      {requirements ? (
        <pre
          aria-labelledby={id}
          tabIndex={0}
          className="max-h-60 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs whitespace-pre-wrap"
        >
          {requirements}
        </pre>
      ) : (
        <p className="text-sm text-muted-foreground">
          {requirements === ""
            ? "The repository has no requirements.txt."
            : "Not known yet: Zillsh reads it at the next deploy."}
        </p>
      )}
      <p className="text-sm text-muted-foreground">Installed at every deploy. It changes with the repository.</p>
    </div>
  );
}

function PackagesForm({
  instance,
  settings,
  result,
  onSave,
  onCancel,
}: {
  instance: Instance;
  settings: InstanceSettings;
  result: Result | undefined;
  onSave: Save;
  onCancel(): void;
}) {
  const id = useId();
  const { formRef, dirty, markSaved } = useDirtyForm();
  const [saving, setSaving] = useState(false);
  const [confirming, setConfirming] = useState<{ body: Body; lines: number[] }>();
  const errors = result?.errors?.packages ?? [];
  const general = [
    ...(result?.errors?.odoo ?? []),
    ...Object.values(result?.errors?.options ?? {}).flat(),
    ...(result?.from === "packages" && result.message ? [result.message] : []),
  ];

  async function send(body: Body, lines: number[]) {
    setSaving(true);
    const outcome = await onSave("packages", body, lines);
    setSaving(false);
    if (outcome === "unchanged") markSaved();
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const { packages, lines } = packagesFromText(String(new FormData(event.currentTarget).get("packages") ?? ""));
    const body = { odooOptions: settings.odooOptions, pythonPackages: packages };
    if (instance.stage === "production") setConfirming({ body, lines });
    else void send(body, lines);
  }

  return (
    <>
      <form method="post" ref={formRef} onSubmit={onSubmit} className="flex flex-col gap-2.5">
        <FormSection title="Python packages" description={packagesDescription}>
          {result?.from === "packages" && general.length > 0 && (
            <Alert variant="destructive">
              <AlertDescription>{general.join(" ")}</AlertDescription>
            </Alert>
          )}
          {result?.from === "packages" && result.unchanged && !dirty && (
            <Alert>
              <AlertDescription>Nothing changed, so nothing was applied.</AlertDescription>
            </Alert>
          )}
          <Requirements requirements={settings.requirements} />
          <Field data-invalid={errors.length > 0 || undefined}>
            <FieldLabel htmlFor={`${id}-packages`}>Extra packages</FieldLabel>
            <Textarea
              id={`${id}-packages`}
              name="packages"
              rows={5}
              defaultValue={settings.pythonPackages.join("\n")}
              placeholder="phonenumbers==8.13.40"
              className="min-h-28 font-mono"
              spellCheck={false}
              autoComplete="off"
              aria-describedby={`${id}-packages-help${errors.length > 0 ? ` ${id}-packages-error` : ""}`}
              aria-invalid={errors.length > 0 || undefined}
            />
            <FieldDescription id={`${id}-packages-help`}>
              One requirement per line, as in a requirements file. Removing a line uninstalls that package, unless Odoo or
              the repository&apos;s requirements.txt needs it.
            </FieldDescription>
            {errors.length > 0 && (
              <FieldError id={`${id}-packages-error`} errors={errors.map(({ message }) => ({ message }))} />
            )}
          </Field>
        </FormSection>
        <FormFooter dirty={dirty} saving={saving} onCancel={onCancel} submitLabel="Save and install" />
      </form>
      <ConfirmDialog
        open={confirming !== undefined}
        onOpenChange={(open) => !open && setConfirming(undefined)}
        title={`Install the packages and restart ${instance.branch}?`}
        description={`${instance.branch} is production. Saving installs the packages, uninstalls those taken off the list, and restarts its Odoo, so open sessions reconnect.`}
        confirmLabel="Save and install"
        onConfirm={async () => {
          if (confirming) await send(confirming.body, confirming.lines);
        }}
      />
    </>
  );
}

/** The packages to read: the repository's file and the extra packages. */
function PackagesView({
  requirements,
  packages,
  footer,
}: {
  requirements: string | null;
  packages: string[];
  footer: ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex flex-col gap-2.5">
      <FormSection title="Python packages" description={packagesDescription}>
        <Requirements requirements={requirements} />
        <div className="flex flex-col gap-2">
          <span id={id} className="text-sm font-medium">
            Extra packages
          </span>
          {packages.length > 0 ? (
            <pre aria-labelledby={id} className="rounded-lg bg-muted p-3 font-mono text-xs whitespace-pre-wrap">
              {packages.join("\n")}
            </pre>
          ) : (
            <p className="text-sm text-muted-foreground">None.</p>
          )}
        </div>
      </FormSection>
      {footer}
    </div>
  );
}
