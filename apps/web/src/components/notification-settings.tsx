"use client";

import { CircleCheck, OctagonAlert } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import {
  DestinationDialog,
  EVENT_GROUPS,
  EVENT_LABELS,
  eventCount,
  type Destination,
} from "@/components/destination-dialog";
import { ConfirmDialog } from "@/components/kit/confirm-dialog";
import { DataList } from "@/components/kit/data-list";
import { FormSection } from "@/components/kit/form-section";
import { ListHeading } from "@/components/kit/list-heading";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";
import { apiErrorMessage, orThrow } from "@/lib/api/error-message";
import { timeAgo } from "@/lib/format";
import { canManageDestinations, canSeeDestinations, type Role } from "@/lib/roles";

/**
 * A destination's last result: whichever of its last success and last failure
 * is newer, with its time, or null when nothing was sent yet.
 */
export function lastResult(
  destination: Pick<Destination, "lastSuccessAt" | "lastFailureAt" | "lastError">,
  now: number,
): { delivered: boolean; text: string } | null {
  const { lastSuccessAt, lastFailureAt, lastError } = destination;
  if (lastFailureAt && (!lastSuccessAt || Date.parse(lastFailureAt) > Date.parse(lastSuccessAt))) {
    return { delivered: false, text: `Failed ${timeAgo(lastFailureAt, now)}${lastError ? `: ${lastError}` : ""}` };
  }
  if (lastSuccessAt) return { delivered: true, text: `Delivered ${timeAgo(lastSuccessAt, now)}` };
  return null;
}

/**
 * The team's Settings → Notifications tab: its destinations, besides the bell.
 * Owners add, edit, test and delete them; admins see the list without the
 * buttons; developers see where notifications show.
 */
export function NotificationSettings({
  teamId,
  role,
  destinations,
  now,
}: {
  teamId: string;
  role: Role;
  /** Null for developers, who may not list them. */
  destinations: Destination[] | null;
  /** The request's time, for "5 min ago". */
  now: number;
}) {
  if (!canSeeDestinations(role) || destinations === null) {
    return (
      <FormSection title="Destinations" description="Only owners and admins see where notifications are sent.">
        <p>The bell at the top shows this team&apos;s notifications.</p>
      </FormSection>
    );
  }
  return <DestinationsList teamId={teamId} manage={canManageDestinations(role)} destinations={destinations} now={now} />;
}

function DestinationsList({
  teamId,
  manage,
  destinations,
  now,
}: {
  teamId: string;
  manage: boolean;
  destinations: Destination[];
  now: number;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Destination | null>(null);
  const [deleting, setDeleting] = useState<Destination | null>(null);
  const [testing, setTesting] = useState<string>();
  const [, startTransition] = useTransition();

  const addButton = (
    <Button variant="outline" className="h-9 px-3.5 font-semibold" disabled={!hydrated} onClick={() => setAdding(true)}>
      Add destination
    </Button>
  );

  /** Sends a test message now; the toast says how it went, and the row's last result follows. */
  async function sendTest(destination: Destination) {
    setTesting(destination.id);
    try {
      const { data, error, response } = await api.POST("/teams/{teamId}/destinations/{destinationId}/test", {
        params: { path: { teamId, destinationId: destination.id } },
      });
      if (!response.ok || !data) toast.error(`Could not test ${destination.name}: ${apiErrorMessage(error)}`);
      else if (data.ok) toast.success(`Test message delivered to ${destination.name}`);
      else toast.error(`Test message to ${destination.name} failed: ${data.error ?? "no answer"}`);
    } catch {
      toast.error("The dashboard cannot be reached. Try again.");
    } finally {
      setTesting(undefined);
      startTransition(() => router.refresh());
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <ListHeading
        title="Destinations"
        count={destinations.length}
        description={
          manage
            ? "Slack channels and webhooks that get this team's notifications, besides the bell. Each takes the events it chooses."
            : "Slack channels and webhooks that get this team's notifications, besides the bell. Only owners change them."
        }
        action={manage && destinations.length > 0 && addButton}
      />
      <DataList
        kind="secondary"
        columns={[
          {
            header: "Destination",
            cell: (destination) => (
              <div className="flex min-w-0 flex-col">
                <span className="font-semibold">{destination.name}</span>
                <span className="truncate font-mono text-xs text-muted-foreground" title={destination.urlHint}>
                  {destination.urlHint}
                </span>
              </div>
            ),
          },
          { header: "Type", cell: (destination) => (destination.type === "slack" ? "Slack" : "Webhook") },
          {
            header: "Events",
            cell: (destination) => (
              <div className="flex flex-wrap items-center gap-2">
                <EventsSummary destination={destination} />
                {destination.productionOnly && <Badge variant="outline">Production only</Badge>}
              </div>
            ),
          },
          {
            header: "Last result",
            cell: (destination) => (
              <div className="flex items-center justify-between gap-3">
                <LastResult destination={destination} now={now} />
                {manage && (
                  <Button
                    variant="outline"
                    size="sm"
                    className="shrink-0"
                    aria-label={`Send test to ${destination.name}`}
                    disabled={!hydrated || testing === destination.id}
                    onClick={() => sendTest(destination)}
                  >
                    {testing === destination.id ? "Sending…" : "Send test"}
                  </Button>
                )}
              </div>
            ),
          },
        ]}
        rows={destinations}
        rowKey={(destination) => destination.id}
        rowLabel={(destination) => destination.name}
        rowMenu={
          manage
            ? (destination) => [
                { label: "Edit…", onClick: () => setEditing(destination) },
                { label: "Delete…", destructive: true, onClick: () => setDeleting(destination) },
              ]
            : undefined
        }
        empty={
          <div className="flex flex-col items-center gap-3">
            <p>No destinations: notifications show in the bell only.</p>
            {manage && addButton}
          </div>
        }
      />

      {manage && (
        <>
          <DestinationDialog teamId={teamId} open={adding} onOpenChange={setAdding} />
          <DestinationDialog
            teamId={teamId}
            destination={editing ?? undefined}
            open={editing !== null}
            onOpenChange={(open) => !open && setEditing(null)}
          />
          <ConfirmDialog
            title={`Delete ${deleting?.name ?? ""}?`}
            description="Zillsh stops sending this team's notifications to it. They still show in the bell."
            confirmLabel="Delete destination"
            destructive
            open={deleting !== null}
            onOpenChange={(open) => !open && setDeleting(null)}
            onConfirm={async () => {
              if (!deleting) return;
              await orThrow(
                api.DELETE("/teams/{teamId}/destinations/{destinationId}", {
                  params: { path: { teamId, destinationId: deleting.id } },
                }),
              );
              router.refresh();
            }}
          />
        </>
      )}
    </div>
  );
}

/** "4 events", which opens the list of them, grouped as in the dialog. */
function EventsSummary({ destination }: { destination: Destination }) {
  const hydrated = useHydrated();
  const summary = eventCount(destination.events);
  return (
    <Popover>
      <PopoverTrigger
        render={<Button variant="link" className="h-auto p-0 font-normal text-foreground underline" />}
        aria-label={`${summary} of ${destination.name}`}
        disabled={!hydrated}
      >
        {summary}
      </PopoverTrigger>
      <PopoverContent align="start" aria-label={`Events of ${destination.name}`}>
        {EVENT_GROUPS.map((group) => {
          const chosen = group.events.filter((event) => destination.events.includes(event));
          return (
            chosen.length > 0 && (
              <div key={group.title} className="grid gap-1">
                <p className="text-xs font-medium text-muted-foreground">{group.title}</p>
                <ul className="grid gap-0.5">
                  {chosen.map((event) => (
                    <li key={event}>{EVENT_LABELS[event]}</li>
                  ))}
                </ul>
              </div>
            )
          );
        })}
        {destination.productionOnly && (
          <p className="text-xs text-muted-foreground">About Production instances only. Server events always.</p>
        )}
      </PopoverContent>
    </Popover>
  );
}

function LastResult({ destination, now }: { destination: Destination; now: number }) {
  const result = lastResult(destination, now);
  if (!result) return <span className="text-muted-foreground">Nothing sent yet</span>;
  return result.delivered ? (
    <span className="inline-flex items-center gap-1.5">
      <CircleCheck aria-hidden className="size-4 shrink-0 text-status-good" />
      {result.text}
    </span>
  ) : (
    <span className="inline-flex items-center gap-1.5 text-destructive">
      <OctagonAlert aria-hidden className="size-4 shrink-0" />
      {result.text}
    </span>
  );
}
