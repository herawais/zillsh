"use client";

import { Boxes as BoxesIcon } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { hasCpuShare, InstanceCard, lastBackupText, ramOf } from "@/components/instance-card";
import { InstancesViewSwitch } from "@/components/instances-view-switch";
import { CardGrid } from "@/components/kit/card-grid";
import { DataList } from "@/components/kit/data-list";
import { EditionPill, ProductionPill } from "@/components/kit/instance-pills";
import { ListToolbar } from "@/components/kit/list-toolbar";
import { useListParam } from "@/components/kit/pager";
import { StatusPill, statusWords } from "@/components/kit/status-pill";
import { UsageBar } from "@/components/kit/usage-bar";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { components } from "@/lib/api/schema";
import type { InstancesView } from "@/lib/instances-view";
import { timeAgo } from "@/lib/format";

type Instance = components["schemas"]["InstanceDto"];

/** In a column of what an instance doesn't support, or can't have read, where it runs. */
const none = <span className="text-muted-foreground">–</span>;

/** Whether its CPU and memory can be read. */
const readable = (instance: Instance) => instance.supports.metrics && instance.metricsAvailable;

/** Readings arrive every minute and send no live event: the list asks again as often. */
const READINGS_EVERY = 60_000;

/**
 * A page of the team's instances, by name: search by name or host name and
 * filter by status (the API does, through ?q= and ?status=), as a list (the
 * default) or as cards (the toolbar's switch), page through them, open one. The live
 * layer renders it anew when an instance, update or repository changes; CPU
 * and RAM are asked again every minute.
 */
export function InstancesList({
  teamId,
  instances,
  total,
  searching,
  now,
  view,
}: {
  teamId: string;
  instances: Instance[];
  view: InstancesView;
  /** All the instances the search and filter match, on every page. */
  total: number;
  searching: boolean;
  /** The request's time, for "2 d ago". */
  now: number;
}) {
  const router = useRouter();
  const [query, setQuery] = useListParam("q", 300);
  const [status, setStatus] = useListParam("status");
  const asList = view === "list";
  const href = (instance: Instance) => `/teams/${teamId}/instances/${instance.id}`;
  const empty = searching ? "No instances match the search." : "No instances yet.";

  useEffect(() => {
    const timer = setInterval(() => document.visibilityState === "visible" && router.refresh(), READINGS_EVERY);
    return () => clearInterval(timer);
  }, [router]);

  return (
    <>
      <ListToolbar
        search={{ placeholder: "Search instances", value: query, onChange: setQuery }}
        filters={
          <NativeSelect aria-label="Status" value={status} onChange={(event) => setStatus(event.target.value)}>
            <NativeSelectOption value="">All statuses</NativeSelectOption>
            {Object.entries(statusWords.instance).map(([value, word]) => (
              <NativeSelectOption key={value} value={value}>
                {word}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        }
        end={<InstancesViewSwitch view={view} />}
      />
      {asList ? (
        <DataList
          pager={{ total }}
          columns={[
            {
              header: "Name",
              cell: (instance) => (
                <span className="inline-flex items-center gap-2">
                  {instance.name}
                  {instance.production && <ProductionPill />}
                </span>
              ),
            },
            { header: "Status", cell: (instance) => <StatusPill status={statusWords.instance[instance.status]} /> },
            { header: "Server", cell: (instance) => instance.serverName },
            { header: "Version", cell: (instance) => instance.odooVersion },
            { header: "Edition", cell: (instance) => <EditionPill edition={instance.edition} /> },
            {
              header: "Last update",
              cell: (instance) =>
                instance.firstRepository?.deployedAt ? timeAgo(instance.firstRepository.deployedAt, now) : "–",
            },
            { header: "Last backup", cell: (instance) => (instance.supports.backups ? lastBackupText(instance, now) : none) },
            // Each header starts where its meter's bar does and spans the bar and its number.
            {
              header: "CPU",
              cell: (instance) =>
                readable(instance) && hasCpuShare(instance) ? <UsageBar label="CPU" percent={instance.cpuPercent} compact /> : none,
            },
            {
              header: "RAM",
              cell: (instance) => (readable(instance) ? <UsageBar label="RAM" {...ramOf(instance)} compact /> : none),
            },
          ]}
          rows={instances}
          rowKey={(instance) => instance.id}
          rowHref={href}
          icon={BoxesIcon}
          empty={empty}
        />
      ) : (
        <CardGrid
          pager={{ total }}
          label="Instances"
          rows={instances}
          rowKey={(instance) => instance.id}
          card={(instance) => <InstanceCard teamId={teamId} instance={instance} now={now} />}
          icon={BoxesIcon}
          empty={empty}
        />
      )}
    </>
  );
}
