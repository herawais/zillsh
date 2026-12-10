"use client";

import { LayoutGrid, List } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { InstanceCard, lastBackupText, ramOf } from "@/components/instance-card";
import { CardGrid } from "@/components/kit/card-grid";
import { DataList } from "@/components/kit/data-list";
import { EditionPill, ProductionPill } from "@/components/kit/instance-pills";
import { ListToolbar } from "@/components/kit/list-toolbar";
import { useListParam } from "@/components/kit/pager";
import { StatusPill, statusWords } from "@/components/kit/status-pill";
import { UsageBar } from "@/components/kit/usage-bar";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { components } from "@/lib/api/schema";
import { timeAgo } from "@/lib/format";

type Instance = components["schemas"]["InstanceDto"];

/** Readings arrive every minute and send no live event: the list asks again as often. */
const READINGS_EVERY = 60_000;

/**
 * A page of the team's instances, by name: search by name or host name and
 * filter by status (the API does, through ?q= and ?status=), as cards (the
 * default) or as a table (?view=list), page through them, open one. The live
 * layer renders it anew when an instance, update or repository changes; CPU
 * and RAM are asked again every minute.
 */
export function InstancesList({
  teamId,
  instances,
  total,
  searching,
  now,
}: {
  teamId: string;
  instances: Instance[];
  /** All the instances the search and filter match, on every page. */
  total: number;
  searching: boolean;
  /** The request's time, for "2 d ago". */
  now: number;
}) {
  const router = useRouter();
  const [query, setQuery] = useListParam("q", 300);
  const [status, setStatus] = useListParam("status");
  const [view, setView] = useListParam("view");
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
          <>
            <NativeSelect aria-label="Status" value={status} onChange={(event) => setStatus(event.target.value)}>
              <NativeSelectOption value="">All statuses</NativeSelectOption>
              {Object.entries(statusWords.instance).map(([value, word]) => (
                <NativeSelectOption key={value} value={value}>
                  {word}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <ToggleGroup
              aria-label="View"
              variant="outline"
              spacing={0}
              value={[asList ? "list" : "cards"]}
              onValueChange={(value) => value[0] && setView(value[0] === "list" ? "list" : "")}
            >
              <ToggleGroupItem value="cards" className="h-9 gap-1.5 px-3">
                <LayoutGrid aria-hidden />
                Cards
              </ToggleGroupItem>
              <ToggleGroupItem value="list" className="h-9 gap-1.5 px-3">
                <List aria-hidden />
                List
              </ToggleGroupItem>
            </ToggleGroup>
          </>
        }
        pager={{ total }}
      />
      {asList ? (
        <DataList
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
            { header: "Last backup", cell: (instance) => lastBackupText(instance, now) },
            {
              header: "CPU",
              cell: (instance) => <UsageBar label="CPU" percent={instance.cpuPercent} compact />,
              align: "end",
            },
            {
              header: "RAM",
              cell: (instance) => <UsageBar label="RAM" {...ramOf(instance)} compact />,
              align: "end",
            },
          ]}
          rows={instances}
          rowKey={(instance) => instance.id}
          rowHref={href}
          empty={empty}
        />
      ) : (
        <CardGrid
          label="Instances"
          rows={instances}
          rowKey={(instance) => instance.id}
          card={(instance) => <InstanceCard teamId={teamId} instance={instance} now={now} />}
          empty={empty}
        />
      )}
    </>
  );
}
