import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A titled part of a form or of a record's settings: a band across the content
 * width, 24px above and below, with a Line before it when it follows another
 * section. From `lg`, the title (Emphasis) and a one- or two-line description
 * (Small, Ink 2) take the left third and the fields the right two thirds, on the
 * page, without a panel. Below `lg` the fields go under the title.
 *
 * Fields take their column's width, with their labels (Small 500) above, help
 * text below and errors under the field they belong to. Short related fields may
 * sit two to a row.
 */
export function FormSection({
  title,
  description,
  wide = false,
  children,
}: {
  title: string;
  description?: ReactNode;
  /**
   * The fields go under the title, across the content width, for what two thirds
   * would squeeze: a side-by-side diff (DiffView). Use it for that only; fields
   * stay in two columns.
   */
  wide?: boolean;
  children: ReactNode;
}) {
  return (
    <SectionColumns title={title} description={description} wide={wide} className={ruleAfterSection}>
      {children}
    </SectionColumns>
  );
}

/**
 * A Line above a section that follows another: in the same parent, or as the
 * first section of a form that follows one (Add server), or that follows a form
 * holding one (the instance's Settings tab, whose sections are forms of their own).
 */
const ruleAfterSection = [
  "[[data-form-section]~&]:border-t",
  "[[data-form-section]~form>&]:border-t",
  "[form:has([data-form-section])~form>&]:border-t",
].join(" ");

/**
 * The layout FormSection and DangerZone share: a titled band, the title on the
 * left and the fields across the right two thirds. For the kit only; pages use
 * FormSection or DangerZone.
 *
 * The section is a size container, so one in a column narrower than 768px (the
 * invite page's) stacks even from `lg`.
 */
export function SectionColumns({
  title,
  description,
  danger = false,
  wide = false,
  className,
  children,
}: {
  title: string;
  description?: ReactNode;
  /** The danger zone's red title, and its fields in a red-bordered box: its one box, since the box carries meaning there. */
  danger?: boolean;
  /** The title above the fields, and the fields across the full width (FormSection's `wide`). */
  wide?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section
      aria-label={title}
      data-form-section
      data-form-section-wide={wide || undefined}
      data-danger-zone={danger || undefined}
      className={cn("@container -mx-(--inset) px-(--inset) py-6", className)}
    >
      <div className={cn("grid gap-x-8 gap-y-3", !wide && "lg:@3xl:grid-cols-3")}>
        <div data-form-section-heading className="flex flex-col gap-1">
          <h2 className={cn("text-emphasis font-semibold", danger && "text-destructive")}>{title}</h2>
          {description && <p className="text-xs text-muted-foreground">{description}</p>}
        </div>
        <div
          data-form-panel
          className={cn(
            "flex min-w-0 flex-col gap-4",
            !wide && "lg:@3xl:col-span-2",
            danger && "rounded-xl border border-destructive/40 p-4",
          )}
        >
          {children}
        </div>
      </div>
    </section>
  );
}
