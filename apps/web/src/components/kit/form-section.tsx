import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * A titled part of a form or of a record's settings, as wide as the page (the
 * full-width rule in apps/web/AGENTS.md). From `lg`, a grid of three columns: the
 * title and a one- or two-line description in the left one, the fields in a panel
 * across the right two. Below `lg` the panel goes under the title. A section that
 * follows another starts with a rule.
 *
 * Fields take the panel's width, with their labels above, help text below and
 * errors under the field they belong to. Short related fields may sit two to a row.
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
   * The panel goes under the title, across the page's full width, for what two
   * thirds would squeeze: a side-by-side diff (DiffView). Use it for that only;
   * fields stay in two columns.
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
 * A rule above a section that follows another: in the same parent, or as the first
 * section of a form that follows one (Add server), or that follows a form holding
 * one (the instance's Settings tab, whose sections are forms of their own).
 */
const ruleAfterSection = [
  "[[data-form-section]~&]:border-t [[data-form-section]~&]:pt-6",
  "[[data-form-section]~form>&]:border-t [[data-form-section]~form>&]:pt-6",
  "[form:has([data-form-section])~form>&]:border-t [form:has([data-form-section])~form>&]:pt-6",
].join(" ");

/**
 * The layout FormSection and DangerZone share: a titled region, the title on the
 * left and a panel across the right two thirds. For the kit only; pages use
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
  /** The danger zone's red title and red-bordered panel. */
  danger?: boolean;
  /** The title above the panel, and the panel across the full width (FormSection's `wide`). */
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
      className={cn("@container", className)}
    >
      <div className={cn("grid gap-x-8 gap-y-3", !wide && "lg:@3xl:grid-cols-3")}>
        <div data-form-section-heading className="flex flex-col gap-1">
          <h2 className={cn("text-[15px] font-semibold", danger && "text-destructive")}>{title}</h2>
          {description && <p className="text-[13px] text-muted-foreground">{description}</p>}
        </div>
        <div
          data-form-panel
          className={cn(
            "flex min-w-0 flex-col gap-[18px] rounded-xl border bg-card p-5",
            !wide && "lg:@3xl:col-span-2",
            danger && "border-destructive/40",
          )}
        >
          {children}
        </div>
      </div>
    </section>
  );
}
