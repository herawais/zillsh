"use client";

import { X } from "lucide-react";
import Link from "next/link";
import { DataList } from "@/components/kit/data-list";
import { ListToolbar } from "@/components/kit/list-toolbar";
import { useListParam } from "@/components/kit/pager";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { components } from "@/lib/api/schema";

/** An activity row, with its time formatted by the server, so both render the same text. */
export type ActivityRow = components["schemas"]["ActivityDto"] & { when: string };

/** The kind filter's choices: the API's groups, the part of a kind before the dot. */
export const kindGroups = [
  { value: "build", label: "Builds" },
  { value: "instance", label: "Instances" },
  { value: "stage", label: "Stages" },
  { value: "backup", label: "Backups" },
  { value: "restore", label: "Restores" },
  { value: "server", label: "Servers" },
  { value: "alert", label: "Alerts" },
  { value: "member", label: "Members" },
] as const;

/**
 * A page of the team's activity, newest first: search by message, filter by
 * project and kind (the API does, through ?q=, ?projectId= and ?kind=), page
 * through it. An instance filter (?instanceId=, from an Overview's "View all")
 * shows as a chip that clears it.
 */
export function ActivityList({
  rows,
  total,
  searching,
  projects,
  instance,
}: {
  rows: ActivityRow[];
  /** All the rows the search and filters match, on every page. */
  total: number;
  searching: boolean;
  projects: { id: string; name: string }[];
  /** The instance the list is narrowed to, in words, if any. */
  instance?: string;
}) {
  const [query, setQuery] = useListParam("q", 300);
  const [project, setProject] = useListParam("projectId");
  const [kind, setKind] = useListParam("kind");
  const [, setInstance] = useListParam("instanceId");
  const projectName = new Map(projects.map(({ id, name }) => [id, name]));

  return (
    <>
      <ListToolbar
        search={{ placeholder: "Search activity", value: query, onChange: setQuery }}
        filters={
          <>
            <NativeSelect aria-label="Project" value={project} onChange={(event) => setProject(event.target.value)}>
              <NativeSelectOption value="">All projects</NativeSelectOption>
              {projects.map(({ id, name }) => (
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
            {instance && (
              <Button
                type="button"
                variant="outline"
                className="h-9 gap-1.5 px-3"
                aria-label={`Only ${instance}: show every instance`}
                onClick={() => setInstance("")}
              >
                Only {instance}
                <X aria-hidden />
              </Button>
            )}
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
          { header: "Project", cell: (row) => (row.projectId ? (projectName.get(row.projectId) ?? "–") : "–") },
          { header: "Branch", cell: (row) => row.branch ?? "" },
          { header: "By", cell: (row) => row.actor?.name ?? "Zill" },
          { header: "When", cell: (row) => row.when, align: "end" },
        ]}
        rows={rows}
        empty={searching ? "No activity matches the search." : "Nothing has happened in this team yet."}
      />
    </>
  );
}
