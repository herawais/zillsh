"use client";

import Link from "next/link";
import { DataList } from "@/components/kit/data-list";
import { ListToolbar } from "@/components/kit/list-toolbar";
import { useListParam } from "@/components/kit/pager";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { kindGroups } from "@/lib/activity";
import type { components } from "@/lib/api/schema";

/** An activity row, with its time formatted by the server, so both render the same text. */
export type ActivityRow = components["schemas"]["ActivityDto"] & { when: string };

/**
 * A page of the team's activity, newest first: search by message, filter by
 * instance and kind (the API does, through ?q=, ?instanceId= and ?kind=), page
 * through it. An instance's "View all" opens it filtered to that instance.
 */
export function ActivityList({
  rows,
  total,
  searching,
  instances,
}: {
  rows: ActivityRow[];
  /** All the rows the search and filters match, on every page. */
  total: number;
  searching: boolean;
  /** For the filter and the rows' instance names; the page adds a removed one it filters by. */
  instances: { id: string; name: string }[];
}) {
  const [query, setQuery] = useListParam("q", 300);
  const [instance, setInstance] = useListParam("instanceId");
  const [kind, setKind] = useListParam("kind");
  const instanceName = new Map(instances.map(({ id, name }) => [id, name]));

  return (
    <>
      <ListToolbar
        search={{ placeholder: "Search activity", value: query, onChange: setQuery }}
        filters={
          <>
            <NativeSelect aria-label="Instance" value={instance} onChange={(event) => setInstance(event.target.value)}>
              <NativeSelectOption value="">All instances</NativeSelectOption>
              {instances.map(({ id, name }) => (
                <NativeSelectOption key={id} value={id}>
                  {name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <NativeSelect aria-label="Kind" value={kind} onChange={(event) => setKind(event.target.value)}>
              <NativeSelectOption value="">All kinds</NativeSelectOption>
              {kindGroups.map(({ value, label }) => (
                <NativeSelectOption key={value} value={value}>
                  {label}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </>
        }
        pager={{ total }}
      />
      <DataList
        rowKey={(row) => row.id}
        columns={[
          {
            header: "What",
            cell: (row) =>
              row.link ? (
                <Link href={row.link} className="font-medium text-foreground hover:underline">
                  {row.message}
                </Link>
              ) : (
                row.message
              ),
          },
          { header: "Instance", cell: (row) => (row.instanceId ? (instanceName.get(row.instanceId) ?? "–") : "–") },
          { header: "By", cell: (row) => row.actor?.name ?? "Zillsh" },
          { header: "When", cell: (row) => row.when, align: "end" },
        ]}
        rows={rows}
        empty={searching ? "No activity matches the search." : "Nothing has happened in this team yet."}
      />
    </>
  );
}
