import Link from "next/link";
import type { ReactNode } from "react";

/**
 * Above a secondary list in a record's tab (pending invites on Members) or on
 * the team's Overview: its title and how many rows it has, in place of a
 * toolbar. The list after it is a DataList with kind="secondary". `more` links
 * to the full list, at the right end ("View all"), when this one shows a part.
 */
export function ListHeading({
  title,
  count,
  description,
  more,
}: {
  title: string;
  count: number;
  description?: ReactNode;
  /** `name` is the link's accessible name, when "View all" alone is not enough. */
  more?: { href: string; name?: string };
}) {
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-baseline gap-2">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        <span className="text-[13px] text-muted-foreground tabular-nums">{count}</span>
        {more && (
          <Link
            href={more.href}
            aria-label={more.name}
            className="ml-auto text-[13px] font-semibold text-primary underline-offset-4 hover:underline"
          >
            View all <span aria-hidden>→</span>
          </Link>
        )}
      </div>
      {description && <p className="text-[13px] text-muted-foreground">{description}</p>}
    </div>
  );
}
