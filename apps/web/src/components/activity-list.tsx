"use client";

import Link from "next/link";
import { useState } from "react";
import { DataList } from "@/components/kit/data-list";
import { ListToolbar } from "@/components/kit/list-toolbar";
import type { components } from "@/lib/api/schema";

/** An activity row, with its time formatted by the server, so both render the same text. */
export type ActivityRow = components["schemas"]["ActivityDto"] & { when: string };

/**
 * The team's latest activity, newest first.
 * ponytail: searches the latest 100 in the browser; T-047 moves search, filters and the
 * pager to the server (T-048) and adds live updates (T-044).
 */
export function ActivityList({ rows }: { rows: ActivityRow[] }) {
  const [query, setQuery] = useState("");
  const needle = query.trim().toLowerCase();
  const shown = needle
    ? rows.filter((row) =>
        [row.message, row.branch, row.actor?.name].some((text) =>
          text?.toLowerCase().includes(needle),
        ),
      )
    : rows;

  return (
    <div className="flex flex-col gap-5">
      <ListToolbar
        search={{ placeholder: "Search activity", value: query, onChange: setQuery }}
        count={`${shown.length} ${shown.length === 1 ? "event" : "events"}`}
      />
      <DataList
        rowKey={(row) => row.id}
        rowLabel={(row) => row.message}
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
          { header: "Branch", cell: (row) => row.branch ?? "" },
          { header: "By", cell: (row) => row.actor?.name ?? "Zill" },
          { header: "When", cell: (row) => row.when, align: "end" },
        ]}
        rows={shown}
        empty={needle ? "No activity matches your search." : "Nothing has happened in this team yet."}
      />
    </div>
  );
}
