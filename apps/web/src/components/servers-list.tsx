"use client";

import { useState } from "react";
import { DeleteServerDialog } from "@/components/delete-server-dialog";
import { DataList } from "@/components/kit/data-list";
import { ListToolbar } from "@/components/kit/list-toolbar";
import { useListParam } from "@/components/kit/pager";
import { StatusPill, statusWords } from "@/components/kit/status-pill";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { components } from "@/lib/api/schema";

/** A server, with the date it was added formatted by the server, so both render the same text. */
type Server = components["schemas"]["ServerSummaryDto"] & { added: string };

/**
 * A page of the team's servers, by name: search by name or host and filter by
 * status (the API does, through ?q= and ?status=), page through them, open one,
 * or delete it.
 */
export function ServersList({
  teamId,
  servers,
  total,
  searching,
  canManage,
}: {
  teamId: string;
  servers: Server[];
  /** All the servers the search and filter match, on every page. */
  total: number;
  searching: boolean;
  canManage: boolean;
}) {
  const [query, setQuery] = useListParam("q", 300);
  const [status, setStatus] = useListParam("status");
  const [deleting, setDeleting] = useState<Server | null>(null);
  const href = (server: Server) => `/teams/${teamId}/servers/${server.id}`;

  return (
    <>
      <ListToolbar
        search={{ placeholder: "Search servers", value: query, onChange: setQuery }}
        filters={
          <NativeSelect aria-label="Status" value={status} onChange={(event) => setStatus(event.target.value)}>
            <NativeSelectOption value="">All statuses</NativeSelectOption>
            {Object.entries(statusWords.server).map(([value, word]) => (
              <NativeSelectOption key={value} value={value}>
                {word}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        }
        pager={{ total }}
      />
      <DataList
        columns={[
          { header: "Name", cell: (server) => server.name },
          {
            header: "Address",
            cell: (server) => (
              <span className="font-mono text-[13px] text-secondary-foreground">
                {server.user}@{server.host}:{server.port}
              </span>
            ),
          },
          { header: "Status", cell: (server) => <StatusPill status={statusWords.server[server.status]} /> },
          { header: "Added", cell: (server) => server.added, align: "end" },
        ]}
        rows={servers}
        rowKey={(server) => server.id}
        rowLabel={(server) => server.name}
        rowHref={href}
        rowMenu={
          canManage
            ? (server) => [
                { label: "Open", href: href(server) },
                { label: "Delete server…", destructive: true, onClick: () => setDeleting(server) },
              ]
            : undefined
        }
        empty={searching ? "No servers match the search." : "No servers yet."}
      />
      {deleting && (
        <DeleteServerDialog
          key={deleting.id}
          teamId={teamId}
          server={deleting}
          open
          onOpenChange={(open) => !open && setDeleting(null)}
        />
      )}
    </>
  );
}
