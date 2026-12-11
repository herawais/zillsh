import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

/** A part of a stat's note line; `bad` colors it, and only it: red, or amber for a warning. */
export type StatNote = { text: string; bad?: "critical" | "warning" };

const badText = { critical: "text-status-critical-text", warning: "text-status-warning-text" };

/**
 * The Overview's numbers, side by side in one band across the content width,
 * separated by Lines, with no cards: five from `lg`, fewer to a row below.
 * Its `children` are Stats.
 */
export function StatStrip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <section
      aria-label={label}
      data-stat-strip
      className="-mx-(--inset) grid grid-cols-2 overflow-hidden border-b sm:grid-cols-3 lg:grid-cols-5"
    >
      {children}
    </section>
  );
}

/**
 * One number of the strip: the value at Stat, its label under it, then a note
 * line whose parts join with ", ". A part that says something is wrong is red or
 * amber, never the whole stat; its words carry the meaning, the color only
 * supplements them. With `href` it links to its list. `loading` shows its shape
 * until its numbers arrive. The label comes first for screen readers ("Instances
 * 3 of 4 running"); the value shows above it.
 */
export function Stat({
  label,
  value,
  notes = [],
  href,
  loading = false,
}: {
  label: string;
  value?: number;
  notes?: StatNote[];
  href?: string;
  loading?: boolean;
}) {
  const body = (
    <>
      <div data-stat-label className="order-2 text-xs text-muted-foreground">
        {label}
      </div>
      {loading ? (
        <>
          <Skeleton className="order-1 my-0.5 h-6 w-12" />
          <Skeleton className="order-3 mt-1 h-3.5 w-28" />
        </>
      ) : (
        <>
          <div data-stat-value className="order-1 text-stat tabular-nums">
            {value}
          </div>
          <div className="order-3 text-xs text-muted-foreground">
            {notes.map((note, index) => (
              <Fragment key={note.text}>
                {index > 0 && ", "}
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
  // Lines only between stats: each draws its left and top edge, and the strip clips the outer ones.
  const cell = "-mt-px -ml-px flex min-w-0 flex-col border-t border-l px-(--inset) py-4";
  if (href && !loading) {
    return (
      <Link
        href={href}
        data-stat
        className={cn(
          cell,
          "transition-colors outline-none hover:bg-hover focus-visible:bg-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
        )}
      >
        {body}
      </Link>
    );
  }
  return (
    <div data-stat aria-busy={loading || undefined} className={cell}>
      {body}
    </div>
  );
}
