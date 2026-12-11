import Link from "next/link";
import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Above a secondary list in a record's tab (pending invites on Members) or on
 * the team's Overview: its title and how many rows it has, in place of a
 * toolbar. The list after it is a DataList with kind="secondary", which draws a
 * Line above itself. `more` links
 * to the full list, at the right end ("View all"), when this one shows a part;
 * `action` puts the tab's own action there instead ("Attach repository").
 */
export function ListHeading({
  title,
  count,
  description,
  more,
  action,
  className,
}: {
  title: string;
  /** Left out while the list loads. */
  count?: number;
  description?: ReactNode;
  /** `name` is the link's accessible name, when "View all" alone is not enough. */
  more?: { href: string; name?: string };
  action?: ReactNode;
  className?: string;
}) {
  return (
    <div data-list-heading className={cn("flex flex-col gap-0.5", className)}>
      <div className="flex min-h-7 items-center gap-2">
        <h2 className="text-emphasis font-semibold">{title}</h2>
        {count !== undefined && <span className="text-xs text-muted-foreground tabular-nums">{count}</span>}
        {more && (
          <Link
            href={more.href}
            aria-label={more.name}
            className="ml-auto text-xs font-medium text-primary underline-offset-4 hover:underline"
          >
            View all
          </Link>
        )}
        {action && <div className="ml-auto flex items-center gap-2">{action}</div>}
      </div>
      {description && <p className="text-xs text-muted-foreground">{description}</p>}
    </div>
  );
}
