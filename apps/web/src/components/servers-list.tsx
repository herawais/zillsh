"use client";

import { useState } from "react";
import { DeleteServerDialog } from "@/components/delete-server-dialog";
import { DataList } from "@/components/kit/data-list";
import { ListToolbar } from "@/components/kit/list-toolbar";
import { StatusPill, statusWords } from "@/components/kit/status-pill";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import type { components } from "@/lib/api/schema";

/** A server, with the date it was added formatted by the server, so both render the same text. */
type Server = components["schemas"]["ServerSummaryDto"] & { added: string };
type Status = Server["status"];

/** The team's servers: search by name or address, filter by status, open one, or delete it. */
export function ServersList({
  teamId,
  servers,
  canManage,
}: {
  teamId: string;
  servers: Server[];
  canManage: boolean;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState<Status | "all">("all");
  const [deleting, setDeleting] = useState<Server | null>(null);

  const needle = query.trim().toLowerCase();
  const shown = servers.filter(
    (server) =>
      (status === "all" || server.status === status) &&
      `${server.name} ${server.user}@${server.host}:${server.port}`.toLowerCase().includes(needle),
  );
  const href = (server: Server) => `/teams/${teamId}/servers/${server.id}`;

  return (
    <>
      <ListToolbar
        search={{ placeholder: "Search servers", value: query, onChange: setQuery }}
        filters={
          <NativeSelect
            aria-label="Status"
            value={status}
            onChange={(event) => setStatus(event.target.value as Status | "all")}
          >
            <NativeSelectOption value="all">All statuses</NativeSelectOption>
            {Object.entries(statusWords.server).map(([value, word]) => (
              <NativeSelectOption key={value} value={value}>
                {word}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        }
        count={`${shown.length} ${shown.length === 1 ? "server" : "servers"}`}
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
        rows={shown}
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
        empty={servers.length === 0 ? "No servers yet." : "No servers match the search."}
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
