import type { ReactNode } from "react";
import { SectionColumns } from "./form-section";

/**
 * The last section of a record's settings, after a rule, laid out like a
 * FormSection: "Danger zone" on the left, and on the right a red-bordered panel
 * with each destructive action and what it does.
 * Its `action` is usually a ConfirmDialog whose trigger is the action's label;
 * the same dialog the record's "⋯" menu opens.
 */
export function DangerZone({
  items,
}: {
  items: { title: string; description: ReactNode; action: ReactNode }[];
}) {
  return (
    <SectionColumns title="Danger zone" danger className="border-t pt-6">
      {items.map((item) => (
        <div key={item.title} className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-[1_1_360px] flex-col gap-0.5">
            <span className="font-semibold">{item.title}</span>
            <span className="text-[13px] text-muted-foreground">{item.description}</span>
          </div>
          {item.action}
        </div>
      ))}
    </SectionColumns>
  );
}
