import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { EmptyState, LIST_ERROR } from "./empty-state";

/**
 * A list as cards: the Instances list's card view, and the Overview's production
 * instances. Two cards to a row from `lg`, one below, across the content width;
 * each card is Paper with a Line border, 8px corners and no shadow. Like a
 * DataList, it is the page's primary list by default, under its ListToolbar, and
 * its empty, loading and error states are the same centered block, edge to edge.
 * Each card is the component `card` renders, usually an <article>.
 *
 * A primary grid sits under its toolbar, 24px from it, and shows its states edge
 * to edge like a DataList; a secondary one (on the Overview) sits in the page's
 * padded content, so its states are a card of their own.
 */
export function CardGrid<T>({
  label,
  rows,
  rowKey,
  card,
  empty,
  state,
  kind = "primary",
}: {
  /** Names the list, for example "Instances". */
  label: string;
  rows: T[];
  rowKey(row: T): string;
  card(row: T): ReactNode;
  empty: ReactNode;
  state?: "loading" | "error";
  kind?: "primary" | "secondary";
}) {
  if (state || rows.length === 0) {
    return (
      <div
        data-list={kind}
        data-card-grid
        className={kind === "primary" ? "-mx-(--inset) border-b" : "rounded-xl border"}
      >
        {state === "loading" ? (
          <EmptyState state="loading">Loading…</EmptyState>
        ) : state === "error" ? (
          <EmptyState state="error">{LIST_ERROR}</EmptyState>
        ) : (
          <EmptyState>{empty}</EmptyState>
        )}
      </div>
    );
  }
  return (
    <ul
      data-list={kind}
      data-card-grid
      aria-label={label}
      className={cn("grid gap-4 lg:grid-cols-2", kind === "primary" && "py-6")}
    >
      {rows.map((row) => (
        <li key={rowKey(row)} data-card className="flex min-w-0 flex-col [&>*]:grow">
          {card(row)}
        </li>
      ))}
    </ul>
  );
}
