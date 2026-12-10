import { useId, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A dashboard panel, on the team's Overview: a card with its title, an optional
 * count beside it and an action or link at its right end, then its content.
 * Loading and empty states show inside it; `busy` marks it while it loads.
 * Panels sit side by side in a grid that spans the content width.
 */
export function Panel({
  title,
  count,
  action,
  busy = false,
  className,
  children,
}: {
  title: string;
  count?: number;
  action?: ReactNode;
  busy?: boolean;
  className?: string;
  children: ReactNode;
}) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      aria-busy={busy || undefined}
      data-panel
      className={cn("flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-5", className)}
    >
      <div className="flex min-h-8 items-center gap-2">
        <h2 id={headingId} className="text-[15px] font-semibold">
          {title}
        </h2>
        {count !== undefined && <span className="text-[13px] text-muted-foreground tabular-nums">{count}</span>}
        {action && <div className="ml-auto flex items-center gap-2">{action}</div>}
      </div>
      {children}
    </section>
  );
}
