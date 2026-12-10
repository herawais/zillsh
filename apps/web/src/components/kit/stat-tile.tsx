import Link from "next/link";
import { Fragment } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** A part of a tile's small line; `bad` colors it, and only it: red, or amber for a warning. */
export type TileNote = { text: string; bad?: "critical" | "warning" };

const badText = { critical: "text-status-critical-text", warning: "text-status-warning-text" };

/**
 * A stat tile, in the Overview's row of five: a label, a big number, and a small
 * line under it whose parts join with " · ". A part that says something is wrong
 * is red or amber, never the whole tile; its words carry the meaning, the color
 * only supplements them. With `href` the tile links to its list. `loading` shows
 * the tile's shape until its numbers arrive.
 */
export function StatTile({
  label,
  value,
  notes = [],
  href,
  loading = false,
}: {
  label: string;
  value?: number;
  notes?: TileNote[];
  href?: string;
  loading?: boolean;
}) {
  const body = (
    <>
      {/* Blocks, so a link's name reads "Instances 3 of 4 running". */}
      <div className="text-[13px] font-medium text-muted-foreground">{label}</div>
      {loading ? (
        <>
          <Skeleton className="my-1 h-7 w-14" />
          <Skeleton className="h-4 w-28" />
        </>
      ) : (
        <>
          <div data-tile-value className="text-[28px] leading-9 font-semibold tracking-[-0.01em]">
            {value}
          </div>
          <div className="text-[13px] text-muted-foreground">
            {notes.map((note, index) => (
              <Fragment key={note.text}>
                {index > 0 && " · "}
                <span data-bad={note.bad} className={cn(note.bad && ["font-medium", badText[note.bad]])}>
                  {note.text}
                </span>
              </Fragment>
            ))}
          </div>
        </>
      )}
    </>
  );
  const box = "flex min-w-0 flex-col gap-0.5 rounded-xl border bg-card px-5 py-4";
  if (href && !loading) {
    return (
      <Link
        href={href}
        data-stat-tile
        className={cn(
          box,
          "transition-colors outline-none hover:border-foreground/25 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
        )}
      >
        {body}
      </Link>
    );
  }
  return (
    <div data-stat-tile aria-busy={loading || undefined} className={box}>
      {body}
    </div>
  );
}
