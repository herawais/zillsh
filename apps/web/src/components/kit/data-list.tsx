import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";
import { ActionsMenu, type MenuItem } from "./actions-menu";
import { ClickableRow } from "./clickable-row";

export type Column<T> = { header: string; cell(row: T): ReactNode; align?: "end" };

/**
 * A list as a table. With `rowHref`, the first cell links to the row's record
 * and a click anywhere on the row opens it; with `rowMenu`, the row's own
 * actions sit in a "⋯" at its end. Empty, loading and error states show in the
 * list's own area.
 *
 * A page has one primary list, the default, under its ListToolbar. A record's
 * tab may add secondary lists (pending invites on Members), each under a
 * ListHeading with its count instead of a toolbar.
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
    <div data-list={kind} className="relative overflow-x-auto rounded-xl border bg-card">
      {state === "loading" ? (
        <p role="status" className="px-4 py-10 text-center text-muted-foreground">
          Loading…
        </p>
      ) : state === "error" ? (
        <p role="alert" className="px-4 py-10 text-center text-destructive">
          This list could not be loaded. Reload the page to try again.
        </p>
      ) : rows.length === 0 ? (
        <div className="px-4 py-10 text-center text-muted-foreground">{empty}</div>
      ) : (
        <table className="w-full border-collapse">
          <thead>
            <tr className="bg-muted/50 text-left text-xs text-muted-foreground">
              {columns.map((column) => (
                <th
                  key={column.header}
                  scope="col"
                  className={cn("border-b px-4 py-2.5 font-medium", column.align === "end" && "text-right")}
                >
                  {column.header}
                </th>
              ))}
              {rowMenu && (
                <th scope="col" className="w-13 border-b">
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
                      className={cn("border-b px-4 py-3", column.align === "end" && "text-right")}
                    >
                      {columnIndex === 0 && href ? (
                        <Link href={href} className="font-semibold text-foreground hover:underline">
                          {column.cell(row)}
                        </Link>
                      ) : (
                        column.cell(row)
                      )}
                    </td>
                  ))}
                  {rowMenu && (
                    <td className="border-b px-2 py-1.5 text-right">
                      <ActionsMenu
                        appearance="ghost"
                        label={rowLabel ? `Actions for ${rowLabel(row)}` : `Actions for row ${index + 1}`}
                        items={rowMenu(row)}
                      />
                    </td>
                  )}
                </>
              );
              const key = rowKey?.(row) ?? String(index);
              const className = "transition-colors last:[&>td]:border-0 hover:bg-muted/40";
              return href ? (
                <ClickableRow key={key} href={href} className={className}>
                  {cells}
                </ClickableRow>
              ) : (
                <tr key={key} className={className}>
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
