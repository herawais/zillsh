"use client";

import { GripVertical } from "lucide-react";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from "react";
import { cn } from "@/lib/utils";
import type { MenuItem } from "./actions-menu";
import { listCell, RowMenu, type Column } from "./data-list";
import { EmptyState } from "./empty-state";

/** `keys` with `key` moved to position `to` (from 0), the others keeping their order. */
export function moveKey(keys: string[], key: string, to: number): string[] {
  const rest = keys.filter((other) => other !== key);
  const at = Math.max(0, Math.min(to, rest.length));
  return [...rest.slice(0, at), key, ...rest.slice(at)];
}

const sameOrder = (a: string[], b: string[]) => a.length === b.length && a.every((key, index) => key === b[index]);

type Moving = { key: string; by: "pointer" | "keyboard"; order: string[]; from: string[] };

/**
 * A secondary list whose rows are kept in an order the user sets: the
 * Repositories tab. Each movable row starts with a handle:
 *
 * - **pointer:** drag the handle and drop the row where it belongs
 * - **keyboard:** Space or Enter on the handle picks the row up, the arrow keys
 *   move it, Space or Enter drops it, Escape puts it back
 *
 * A drop that changes the order calls `onReorder` once, with every movable row's
 * key in the new order; the parent then shows that order through `rows` (or puts
 * it back). Rows that `movable` refuses stay after the others, without a handle.
 * Without `onReorder` the list is read-only: no handles. Laid out like a
 * DataList (`data-list="secondary"`), no cell wrapping: put a ListHeading above it.
 */
export function SortableList<T>({
  label,
  columns,
  rows,
  rowKey,
  rowLabel,
  movable = () => true,
  onReorder,
  rowMenu,
  empty,
}: {
  /** Names the list in what a screen reader hears, for example "repositories". */
  label: string;
  columns: Column<T>[];
  rows: T[];
  rowKey(row: T): string;
  /** Names a row's handle ("Move acme/addons") and its "⋯" ("Actions for acme/addons"). */
  rowLabel(row: T): string;
  movable?(row: T): boolean;
  onReorder?(keys: string[]): void;
  rowMenu?(row: T): MenuItem[];
  empty: ReactNode;
}) {
  const id = useId();
  const [moving, setMoving] = useState<Moving | null>(null);
  const [said, setSaid] = useState("");
  const rowRefs = useRef(new Map<string, HTMLTableRowElement>());
  const handleRefs = useRef(new Map<string, HTMLButtonElement>());

  const byKey = new Map(rows.map((row) => [rowKey(row), row]));
  const movableKeys = rows.filter((row) => movable(row)).map(rowKey);
  const fixed = rows.filter((row) => !movable(row));
  const order = moving?.order ?? movableKeys;
  const shown = [...order.flatMap((key) => (byKey.has(key) ? [byKey.get(key)!] : [])), ...fixed];
  const sortable = onReorder !== undefined && movableKeys.length > 1;
  const nameOf = (key: string) => rowLabel(byKey.get(key)!);
  const where = (keys: string[], key: string) => `position ${keys.indexOf(key) + 1} of ${keys.length}`;

  // Moving a row moves its DOM node, which loses the focus: give it back to the handle.
  useLayoutEffect(() => {
    if (moving?.by !== "keyboard") return;
    const handle = handleRefs.current.get(moving.key);
    if (handle && document.activeElement !== handle) handle.focus();
  }, [moving]);

  function start(key: string, by: Moving["by"]) {
    setMoving({ key, by, order: movableKeys, from: movableKeys });
  }

  function drop(current: Moving) {
    setMoving(null);
    if (sameOrder(current.order, current.from)) {
      setSaid(`${nameOf(current.key)} stays at ${where(current.from, current.key)}.`);
      return;
    }
    setSaid(`${nameOf(current.key)} dropped at ${where(current.order, current.key)}.`);
    onReorder?.(current.order);
  }

  function cancel(current: Moving) {
    setMoving(null);
    setSaid(`Cancelled. ${nameOf(current.key)} stays at ${where(current.from, current.key)}.`);
  }

  function onKeyDown(event: KeyboardEvent<HTMLButtonElement>, key: string) {
    const active = moving?.key === key && moving.by === "keyboard" ? moving : null;
    if (event.key === " " || event.key === "Enter") {
      event.preventDefault();
      if (active) drop(active);
      else {
        start(key, "keyboard");
        setSaid(
          `Picked up ${nameOf(key)}, ${where(movableKeys, key)}. The arrow keys move it, Space or Enter drops it, Escape cancels.`,
        );
      }
      return;
    }
    if (!active) return;
    if (event.key === "Escape") {
      event.preventDefault();
      cancel(active);
      return;
    }
    const step = event.key === "ArrowUp" ? -1 : event.key === "ArrowDown" ? 1 : 0;
    if (step === 0) return;
    event.preventDefault();
    const next = moveKey(active.order, key, active.order.indexOf(key) + step);
    if (sameOrder(next, active.order)) return;
    setMoving({ ...active, order: next });
    setSaid(`${nameOf(key)} moved to ${where(next, key)}.`);
  }

  function onPointerDown(event: PointerEvent<HTMLButtonElement>, key: string) {
    if (event.button !== 0) return;
    event.preventDefault(); // no text selection while dragging
    event.currentTarget.setPointerCapture?.(event.pointerId);
    start(key, "pointer");
  }

  function onPointerMove(event: PointerEvent<HTMLButtonElement>, key: string) {
    if (moving?.key !== key || moving.by !== "pointer") return;
    // The new place: after every other row whose middle is above the pointer.
    const others = moving.order.filter((other) => other !== key);
    const to = others.filter((other) => {
      const box = rowRefs.current.get(other)?.getBoundingClientRect();
      return box !== undefined && box.top + box.height / 2 < event.clientY;
    }).length;
    const next = moveKey(moving.order, key, to);
    if (!sameOrder(next, moving.order)) setMoving({ ...moving, order: next });
  }

  function onPointerUp(key: string) {
    if (moving?.key === key && moving.by === "pointer") drop(moving);
  }

  return (
    <div data-list="secondary" className="relative -mx-(--inset) overflow-x-auto border-y">
      {sortable && (
        <p id={`${id}-how`} className="sr-only">
          Space or Enter picks up a row, the arrow keys move it, Space or Enter drops it, Escape cancels.
        </p>
      )}
      <p aria-live="assertive" className="sr-only">
        {said}
      </p>
      {rows.length === 0 ? (
        <EmptyState>{empty}</EmptyState>
      ) : (
        <table className="w-full border-collapse tabular-nums" aria-label={label}>
          <thead>
            <tr className="bg-rail text-left text-xs text-muted-foreground">
              {sortable && (
                <th scope="col" className="h-8 w-11 border-b pl-(--inset)">
                  <span className="sr-only">Order</span>
                </th>
              )}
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
            {shown.map((row) => {
              const key = rowKey(row);
              const canMove = sortable && movable(row);
              const lifted = moving?.key === key;
              return (
                <tr
                  key={key}
                  ref={(element) => {
                    if (element) rowRefs.current.set(key, element);
                    else rowRefs.current.delete(key);
                  }}
                  data-moving={lifted || undefined}
                  data-row
                  className={cn("transition-colors last:[&>td]:border-0", lifted ? "bg-selected" : "hover:bg-hover")}
                >
                  {sortable && (
                    <td className="h-9 border-b py-1 pl-[calc(var(--inset)-6px)]">
                      {canMove && (
                        <button
                          type="button"
                          ref={(element) => {
                            if (element) handleRefs.current.set(key, element);
                            else handleRefs.current.delete(key);
                          }}
                          aria-label={`Move ${rowLabel(row)}`}
                          aria-describedby={`${id}-how`}
                          aria-pressed={lifted && moving?.by === "keyboard"}
                          className={cn(
                            "inline-flex size-7 touch-none items-center justify-center rounded-md text-muted-foreground outline-none hover:bg-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring",
                            lifted ? "cursor-grabbing" : "cursor-grab",
                          )}
                          onKeyDown={(event) => onKeyDown(event, key)}
                          onBlur={(event) => {
                            // Focus moved elsewhere (not lost to the row moving): put the row back.
                            if (moving?.key === key && moving.by === "keyboard" && event.relatedTarget) cancel(moving);
                          }}
                          onPointerDown={(event) => onPointerDown(event, key)}
                          onPointerMove={(event) => onPointerMove(event, key)}
                          onPointerUp={() => onPointerUp(key)}
                          onPointerCancel={() => moving?.key === key && setMoving(null)}
                        >
                          <GripVertical aria-hidden className="size-4" />
                        </button>
                      )}
                    </td>
                  )}
                  {columns.map((column) => (
                    <td
                      key={column.header}
                      className={cn("h-9 border-b py-1 whitespace-nowrap", listCell, column.align === "end" && "text-right")}
                    >
                      {column.cell(row)}
                    </td>
                  ))}
                  {rowMenu && (
                    <td className={cn("h-9 border-b py-1 text-right whitespace-nowrap", listCell)}>
                      <RowMenu label={`Actions for ${rowLabel(row)}`} items={rowMenu(row)} />
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}
