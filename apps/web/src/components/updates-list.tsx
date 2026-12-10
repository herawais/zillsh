"use client";

import { DataList } from "@/components/kit/data-list";
import { ListToolbar } from "@/components/kit/list-toolbar";
import { useListParam } from "@/components/kit/pager";
import { StatusPill, statusWords } from "@/components/kit/status-pill";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { components } from "@/lib/api/schema";
import { triggerWords } from "@/lib/update";

type Update = components["schemas"]["UpdateDto"];

/** An update as its row shows it, with times already in words (formatted by the server). */
export type UpdateRow = {
  id: string;
  href: string;
  /** The repository's short commit when there is one repository. */
  commit?: string;
  /** Its message, or "3 repositories". */
  text: string;
  trigger: Update["trigger"];
  upgrade: string;
  status: Update["status"];
  queued: string;
  took: string | null;
};

/**
 * A page of an instance's updates, newest first: search by repository, commit
 * or message and filter by status and trigger (the API does, through ?q=,
 * ?status= and ?trigger=), page through them, open one.
 */
export function UpdatesList({
  updates,
  total,
  searching,
}: {
  updates: UpdateRow[];
  /** All the updates the search and filters match, on every page. */
  total: number;
  searching: boolean;
}) {
  const [query, setQuery] = useListParam("q", 300);
  const [status, setStatus] = useListParam("status");
  const [trigger, setTrigger] = useListParam("trigger");

  return (
    <>
      <ListToolbar
        search={{ placeholder: "Search updates", value: query, onChange: setQuery }}
        filters={
          <>
            <NativeSelect aria-label="Status" value={status} onChange={(event) => setStatus(event.target.value)}>
              <NativeSelectOption value="">All statuses</NativeSelectOption>
              {Object.entries(statusWords.update).map(([value, word]) => (
                <NativeSelectOption key={value} value={value}>
                  {word}
                </NativeSelectOption>
              ))}
            </NativeSelect>
            <NativeSelect aria-label="Trigger" value={trigger} onChange={(event) => setTrigger(event.target.value)}>
              <NativeSelectOption value="">All triggers</NativeSelectOption>
              {Object.entries(triggerWords).map(([value, word]) => (
                <NativeSelectOption key={value} value={value}>
                  {word}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </>
        }
        pager={{ total }}
      />
      <DataList
        columns={[
          {
            header: "Commit",
            cell: (update) => (
              <span className="inline-flex max-w-96 gap-2 truncate">
                {update.commit && <span className="font-mono text-[13px]">{update.commit}</span>}
                <span className="truncate font-normal">{update.text}</span>
              </span>
            ),
          },
          { header: "Trigger", cell: (update) => triggerWords[update.trigger] },
          {
            header: "Upgrade",
            cell: (update) => <span className="inline-block max-w-48 truncate align-bottom">{update.upgrade}</span>,
          },
          { header: "Status", cell: (update) => <StatusPill status={statusWords.update[update.status]} /> },
          { header: "Queued", cell: (update) => update.queued },
          { header: "Took", cell: (update) => update.took ?? "–", align: "end" },
        ]}
        rows={updates}
        rowKey={(update) => update.id}
        rowHref={(update) => update.href}
        empty={searching ? "No updates match the search." : "No updates yet."}
      />
    </>
  );
}
