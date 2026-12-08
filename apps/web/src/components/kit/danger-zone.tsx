import type { ReactNode } from "react";

/**
 * The bottom of a record's settings: each destructive action with what it does.
 * As wide as the column it is in (720px in the Settings template).
 * Its `action` is usually a ConfirmDialog whose trigger is the action's label;
 * the same dialog the record's "⋯" menu opens.
 */
export function DangerZone({
  items,
}: {
  items: { title: string; description: ReactNode; action: ReactNode }[];
}) {
  return (
    <section
      data-danger-zone
      aria-label="Danger zone"
      className="flex w-full flex-col gap-3.5 rounded-xl border border-destructive/40 bg-card p-5"
    >
      <h2 className="text-[15px] font-semibold text-destructive">Danger zone</h2>
      {items.map((item) => (
        <div key={item.title} className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-[1_1_360px] flex-col gap-0.5">
            <span className="font-semibold">{item.title}</span>
            <span className="text-[13px] text-muted-foreground">{item.description}</span>
          </div>
          {item.action}
        </div>
      ))}
    </section>
  );
}
