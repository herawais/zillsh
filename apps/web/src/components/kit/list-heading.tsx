import type { ReactNode } from "react";

/**
 * Above a secondary list in a record's tab (pending invites on Members): its
 * title and how many rows it has, in place of a toolbar. The list after it is a
 * DataList with kind="secondary".
 */
export function ListHeading({
  title,
  count,
  description,
}: {
  title: string;
  count: number;
  description?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline gap-2">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        <span className="text-[13px] text-muted-foreground tabular-nums">{count}</span>
      </div>
      {description && <p className="text-[13px] text-muted-foreground">{description}</p>}
    </div>
  );
}
