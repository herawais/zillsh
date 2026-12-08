import type { ReactNode } from "react";

/**
 * A titled part of a form: one column, at most 720px wide (the Form and Settings
 * templates set the width). Fields go in it with their labels above, help text
 * below and errors under the field they belong to.
 */
export function FormSection({
  title,
  description,
  children,
}: {
  title: string;
  description?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="overflow-hidden rounded-xl border bg-card">
      <div className="flex flex-col gap-1 px-5 pt-5">
        <h2 className="text-[15px] font-semibold">{title}</h2>
        {description && <p className="text-[13px] text-muted-foreground">{description}</p>}
      </div>
      <div className="flex flex-col gap-[18px] p-5">{children}</div>
    </section>
  );
}
