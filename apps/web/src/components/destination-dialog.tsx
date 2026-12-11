"use client";

import { useRouter } from "next/navigation";
import { useId, useState, useTransition, type FormEvent } from "react";
import { CopyField } from "@/components/copy-field";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
  FieldLegend,
  FieldSet,
  FieldTitle,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Switch } from "@/components/ui/switch";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";
import { fieldErrors } from "@/lib/field-errors";

export type Destination = components["schemas"]["DestinationDto"];
type Created = components["schemas"]["CreatedDestinationDto"];
export type EventChoice = Destination["events"][number];
type DestinationType = Destination["type"];

/** What each event choice is called, for every choice the API has (the M14 spec's events table). */
export const EVENT_LABELS: Record<EventChoice, string> = {
  update_failed: "Update failed",
  backup_failed: "Backup failed",
  restore_failed: "Restore failed",
  removal_failed: "Instance removal failed",
  bootstrap_failed: "Server bootstrap failed",
  server_problems: "Server problems",
  update_succeeded: "Update succeeded",
  backup_succeeded: "Backup succeeded",
  restore_succeeded: "Restore succeeded",
  server_ready: "Server ready",
};

/** The choices in two groups, problems first. A new destination takes the problems, as the bell does. */
export const EVENT_GROUPS: { title: "Problems" | "Successes"; events: EventChoice[] }[] = [
  {
    title: "Problems",
    events: ["update_failed", "backup_failed", "restore_failed", "removal_failed", "bootstrap_failed", "server_problems"],
  },
  { title: "Successes", events: ["update_succeeded", "backup_succeeded", "restore_succeeded", "server_ready"] },
];

export const DEFAULT_EVENTS: EventChoice[] = EVENT_GROUPS[0].events;

const EVENT_HINTS: Partial<Record<EventChoice, string>> = {
  server_problems: "Unreachable, disk or memory high, and their recoveries",
};

/** "1 event", "4 events". */
export const eventCount = (events: readonly EventChoice[]) => `${events.length} ${events.length === 1 ? "event" : "events"}`;

const FIELDS = ["name", "url", "events"] as const;
type FieldName = (typeof FIELDS)[number];
type Errors = ReturnType<typeof fieldErrors<FieldName>>;

/**
 * Where the API's refusals that name no field belong: the target rules' words
 * ("Must use HTTPS", "Points at a private address") are about the URL, a taken
 * name about the name. "At most 10" stays over the form.
 */
function guessField(message: string): FieldName | undefined {
  if (/\b(URL|HTTPS?|address|host)\b/i.test(message)) return "url";
  if (/\bname\b/i.test(message)) return "name";
  if (/\bevents\b/i.test(message)) return "events";
  return undefined;
}

/**
 * Add destination, or Edit with `destination`: the type (on Add only), the name,
 * the URL, the events in two groups and the Production switch. Edit's URL starts
 * empty with the hint as its placeholder, and left empty keeps the URL. After
 * adding a Webhook, the dialog shows its secret, once.
 */
export function DestinationDialog({
  teamId,
  destination,
  open,
  onOpenChange,
}: {
  teamId: string;
  /** The destination to edit; left out to add one. */
  destination?: Destination;
  open: boolean;
  onOpenChange(open: boolean): void;
}) {
  const [created, setCreated] = useState<Created>();

  function close() {
    setCreated(undefined);
    onOpenChange(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => (next ? onOpenChange(true) : close())}
      // The secret is shown once: a click beside the dialog must not lose it.
      disablePointerDismissal={created !== undefined}
    >
      <DialogContent className="max-h-[calc(100svh-2rem)] overflow-y-auto sm:max-w-xl" showCloseButton={false}>
        {created?.secret ? (
          <div className="grid gap-4">
            <DialogHeader>
              <DialogTitle>Copy the secret of {created.name}</DialogTitle>
              <DialogDescription>
                It is shown only once: Zillsh doesn&apos;t show it again. Each request carries{" "}
                <code className="font-mono">X-Zill-Signature: sha256=…</code>, the HMAC-SHA256 of its body with this
                secret.
              </DialogDescription>
            </DialogHeader>
            <CopyField label="Webhook secret" value={created.secret} />
            <DialogFooter>
              <Button type="button" onClick={close}>
                Done
              </Button>
            </DialogFooter>
          </div>
        ) : (
          // Mounted only while open: every opening starts from the destination, or from the defaults.
          open && (
            <DestinationForm
              key={destination?.id ?? "new"}
              teamId={teamId}
              destination={destination}
              onCreated={(data) => (data.secret ? setCreated(data) : close())}
              onSaved={close}
            />
          )
        )}
      </DialogContent>
    </Dialog>
  );
}

function DestinationForm({
  teamId,
  destination,
  onCreated,
  onSaved,
}: {
  teamId: string;
  destination?: Destination;
  onCreated(destination: Created): void;
  onSaved(): void;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const id = useId();
  const editing = destination !== undefined;
  const [type, setType] = useState<DestinationType>(destination?.type ?? "slack");
  const [name, setName] = useState(destination?.name ?? "");
  const [url, setUrl] = useState("");
  const [events, setEvents] = useState<EventChoice[]>(destination?.events ?? DEFAULT_EVENTS);
  const [productionOnly, setProductionOnly] = useState(destination?.productionOnly ?? false);
  const [errors, setErrors] = useState<Errors>();
  const [pending, startTransition] = useTransition();

  // In the groups' order, whatever order they were ticked in.
  const chosen = EVENT_GROUPS.flatMap((group) => group.events).filter((event) => events.includes(event));
  const changed =
    !editing ||
    name.trim() !== destination.name ||
    url.trim() !== "" ||
    productionOnly !== destination.productionOnly ||
    chosen.length !== destination.events.length ||
    chosen.some((event) => !destination.events.includes(event));

  function toggle(event: EventChoice, on: boolean) {
    setEvents((current) => (on ? [...current, event] : current.filter((other) => other !== event)));
  }

  function onSubmit(submitted: FormEvent<HTMLFormElement>) {
    submitted.preventDefault();
    const byField: Errors["byField"] = {};
    if (!name.trim()) byField.name = ["Give the destination a name."];
    if (!editing && !url.trim()) byField.url = ["Paste the URL to send to."];
    if (chosen.length === 0) byField.events = ["Choose at least one event."];
    if (Object.keys(byField).length > 0) {
      setErrors({ byField, form: [] });
      return;
    }
    setErrors(undefined);
    startTransition(async () => {
      try {
        const result = editing
          ? await api.PATCH("/teams/{teamId}/destinations/{destinationId}", {
              params: { path: { teamId, destinationId: destination.id } },
              body: { name: name.trim(), events: chosen, productionOnly, ...(url.trim() ? { url: url.trim() } : {}) },
            })
          : await api.POST("/teams/{teamId}/destinations", {
              params: { path: { teamId } },
              body: { type, name: name.trim(), url: url.trim(), events: chosen, productionOnly },
            });
        if (!result.response.ok || !result.data) {
          setErrors(fieldErrors(result.error, FIELDS, guessField));
          return;
        }
        if (editing) onSaved();
        else onCreated(result.data as Created);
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

  const typeOption = (value: DestinationType, title: string, description: string) => (
    <FieldLabel htmlFor={`${id}-${value}`}>
      <Field orientation="horizontal">
        <RadioGroupItem id={`${id}-${value}`} value={value} />
        <FieldContent>
          <FieldTitle>{title}</FieldTitle>
          <FieldDescription>{description}</FieldDescription>
        </FieldContent>
      </Field>
    </FieldLabel>
  );

  return (
    <form method="post" onSubmit={onSubmit} noValidate className="grid gap-4">
      <DialogHeader>
        <DialogTitle>{editing ? `Edit ${destination.name}` : "Add destination"}</DialogTitle>
        <DialogDescription>
          {editing
            ? destination.type === "slack"
              ? "Slack's incoming-webhook format, which Mattermost, Rocket.Chat and Discord's /slack URLs read too."
              : "Zillsh's own JSON, signed with its secret. A new URL keeps the secret."
            : "Zillsh posts the events you choose to it as they happen."}
        </DialogDescription>
      </DialogHeader>
      {!editing && (
        <RadioGroup aria-label="Type" value={type} onValueChange={(value) => setType(value as DestinationType)}>
          {typeOption(
            "slack",
            "Slack",
            "An incoming-webhook URL. Mattermost, Rocket.Chat and Discord's /slack URLs work too.",
          )}
          {typeOption("webhook", "Webhook", "Zillsh's own JSON, signed with a secret shown once.")}
        </RadioGroup>
      )}
      <Field data-invalid={invalid("name")}>
        <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
        <Input
          id={`${id}-name`}
          maxLength={60}
          autoComplete="off"
          placeholder="#prod-alerts"
          value={name}
          onChange={(event) => setName(event.target.value)}
          aria-invalid={invalid("name")}
          aria-describedby={describedBy("name")}
        />
        {fieldError("name")}
      </Field>
      <Field data-invalid={invalid("url")}>
        <FieldLabel htmlFor={`${id}-url`}>URL</FieldLabel>
        <Input
          id={`${id}-url`}
          type="url"
          maxLength={500}
          autoComplete="off"
          spellCheck={false}
          className="font-mono"
          placeholder={
            editing
              ? destination.urlHint
              : type === "slack"
                ? "https://hooks.slack.com/services/…"
                : "https://example.com/zillsh"
          }
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          aria-invalid={invalid("url")}
          aria-describedby={describedBy("url", `${id}-url-hint`)}
        />
        <FieldDescription id={`${id}-url-hint`}>
          {editing
            ? "Leave it empty to keep the current URL."
            : "Kept encrypted. After saving, only its start and last characters show."}
        </FieldDescription>
        {fieldError("url")}
      </Field>
      <div className="grid gap-2">
        <div className="grid gap-4 sm:grid-cols-2">
          {EVENT_GROUPS.map((group) => (
            <FieldSet key={group.title} className="gap-3" aria-describedby={describedBy("events")}>
              <FieldLegend variant="label">{group.title}</FieldLegend>
              {group.events.map((event) => (
                <Field key={event} orientation="horizontal" data-invalid={invalid("events")}>
                  <Checkbox
                    id={`${id}-${event}`}
                    checked={events.includes(event)}
                    onCheckedChange={(on) => toggle(event, on)}
                    aria-invalid={invalid("events")}
                    aria-describedby={EVENT_HINTS[event] && `${id}-${event}-hint`}
                  />
                  <FieldContent>
                    <FieldLabel htmlFor={`${id}-${event}`} className="font-normal">
                      {EVENT_LABELS[event]}
                    </FieldLabel>
                    {EVENT_HINTS[event] && (
                      <FieldDescription id={`${id}-${event}-hint`}>{EVENT_HINTS[event]}</FieldDescription>
                    )}
                  </FieldContent>
                </Field>
              ))}
            </FieldSet>
          ))}
        </div>
        {fieldError("events")}
      </div>
      <Field orientation="horizontal">
        <Switch
          id={`${id}-production`}
          checked={productionOnly}
          onCheckedChange={setProductionOnly}
          aria-describedby={`${id}-production-hint`}
        />
        <FieldContent>
          <FieldLabel htmlFor={`${id}-production`}>Production instances only</FieldLabel>
          <FieldDescription id={`${id}-production-hint`}>
            Events about other instances aren&apos;t sent here. Server events always are.
          </FieldDescription>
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
        <Button type="submit" disabled={!hydrated || pending || !changed}>
          {pending ? (editing ? "Saving…" : "Adding…") : editing ? "Save" : "Add destination"}
        </Button>
      </DialogFooter>
    </form>
  );
}
