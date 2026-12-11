import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { ActionsMenu, type MenuItem } from "./actions-menu";
import { ClickableRow } from "./clickable-row";
import { EmptyState, LIST_ERROR } from "./empty-state";

export type Column<T> = { header: string; cell(row: T): ReactNode; align?: "end" };

/** A list's band: edge to edge in the content area, its first and last cells inset like every band's content. */
export const listCell = "px-3 first:pl-(--inset) last:pr-(--inset)";

/**
 * A list as a table, edge to edge in the content area with no box: a 32px header
 * on Rail, then 36px rows with a Line between them. No cell wraps: each stays on
 * one line, so every row stays 36px. With `rowHref`, the first cell
 * links to the row's record and a click anywhere on the row opens it; with
 * `rowMenu`, the row's own actions sit in a "⋯" at its end, shown on hover and on
 * keyboard focus. Empty, loading and error states are a centered block inside the
 * list. A wide list scrolls sideways inside itself, never the page.
 *
 * A page has one primary list, the default, under its ListToolbar. A record's
 * tab may add secondary lists (pending invites on Members), each under a
 * ListHeading with its count instead of a toolbar; a secondary list draws the
 * Line above itself.
 *
 * Works in server and client components alike. From a server component, menu
 * items can only be links (`href`): a list whose rows have buttons belongs in a
 * client component.
 */
export function DataList<T>({
  kind = "primary",
  columns,
  rows,
  rowKey,
  rowLabel,
  rowHref,
  rowMenu,
  empty,
  state,
}: {
  kind?: "primary" | "secondary";
  columns: Column<T>[];
  rows: T[];
  /** A stable key per row; the index by default. */
  rowKey?(row: T): string;
  /** Names the row's "⋯" button: "Actions for <label>". */
  rowLabel?(row: T): string;
  /** The row's record; a row without one (undefined) opens nothing. */
  rowHref?(row: T): string | undefined;
  rowMenu?(row: T): MenuItem[];
  empty: ReactNode;
  state?: "loading" | "error";
}) {
  return (
    // relative: the sr-only header is positioned inside the scrolling area, not past the page.
    <div
      data-list={kind}
      className={cn("relative -mx-(--inset) overflow-x-auto border-b", kind === "secondary" && "border-t")}
    >
      {state === "loading" ? (
        <EmptyState state="loading">Loading…</EmptyState>
      ) : state === "error" ? (
        <EmptyState state="error">{LIST_ERROR}</EmptyState>
      ) : rows.length === 0 ? (
        <EmptyState>{empty}</EmptyState>
      ) : (
        <table className="w-full border-collapse tabular-nums">
          <thead>
            <tr className="bg-rail text-left text-xs text-muted-foreground">
              {columns.map((column) => (
                <th
                  key={column.header}
                  scope="col"
                  className={cn("h-8 border-b font-medium whitespace-nowrap", listCell, column.align === "end" && "text-right")}
                >
                  {column.header}
                </th>
              ))}
              {rowMenu && (
                <th scope="col" className={cn("w-12 border-b", listCell)}>
                  <span className="sr-only">Actions</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, index) => {
              const href = rowHref?.(row);
              const cells = (
                <>
                  {columns.map((column, columnIndex) => (
                    <td
                      key={column.header}
                      className={cn("h-9 border-b py-1 whitespace-nowrap", listCell, column.align === "end" && "text-right")}
                    >
                      {columnIndex === 0 && href ? (
                        <Link href={href} className="font-medium text-foreground hover:underline">
                          {column.cell(row)}
                        </Link>
                      ) : (
                        column.cell(row)
                      )}
                    </td>
                  ))}
                  {rowMenu && (
                    <td className={cn("h-9 border-b py-1 text-right whitespace-nowrap", listCell)}>
                      <RowMenu
                        label={rowLabel ? `Actions for ${rowLabel(row)}` : `Actions for row ${index + 1}`}
                        items={rowMenu(row)}
                      />
                    </td>
                  )}
                </>
              );
              const key = rowKey?.(row) ?? String(index);
              const className = "transition-colors last:[&>td]:border-b-0 hover:bg-hover";
              return href ? (
                <ClickableRow key={key} href={href} className={className} data-row>
                  {cells}
                </ClickableRow>
              ) : (
                <tr key={key} className={className} data-row>
                  {cells}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

/**
 * A row's "⋯" (in a `data-row`), shown on hover and on keyboard focus where a
 * pointer can hover, and always on touch screens (globals.css).
 */
export function RowMenu({ label, items }: { label: string; items: MenuItem[] }) {
  return (
    <span data-row-menu className="inline-flex">
      <ActionsMenu appearance="ghost" label={label} items={items} />
    </span>
  );
}
