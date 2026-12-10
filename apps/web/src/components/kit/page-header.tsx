"use client";

import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { useHydrated } from "@/hooks/use-hydrated";
import { cn } from "@/lib/utils";
import { ActionsMenu, type Action, type MenuItem } from "./actions-menu";

export type Crumb = { label: string; href?: string };

export type PageHeaderProps = {
  /** From the team or list down to this page; the last one is this page and has no href. */
  breadcrumb: Crumb[];
  title: string;
  /** Status pills and tags (Production, edition), beside the title. */
  pills?: ReactNode;
  /** One line under the title: a URL, a repository, a short description. */
  meta?: ReactNode;
  /**
   * Always in this order, at the top right: the secondary actions, the one
   * primary action, then a "⋯" menu with the rest. Delete and remove go only in
   * the menu, as destructive items, which it puts last.
   */
  actions?: { primary?: Action; secondary?: Action[]; menu?: MenuItem[] };
};

/** The header of every page. Templates render it; pages pass its props. */
export function PageHeader({ breadcrumb, title, pills, meta, actions }: PageHeaderProps) {
  const hasActions = Boolean(actions?.primary || actions?.secondary?.length || actions?.menu?.length);

  return (
    <div data-page-header className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex min-w-0 flex-col gap-1.5">
        {breadcrumb.length > 0 && (
          <nav aria-label="Breadcrumb" className="text-[13px] text-muted-foreground">
            <ol className="flex flex-wrap items-center gap-1.5">
              {breadcrumb.map((crumb, index) => (
                <li key={`${index}-${crumb.label}`} className="flex items-center gap-1.5">
                  {index > 0 && <span aria-hidden>/</span>}
                  {crumb.href ? (
                    <Link href={crumb.href} className="hover:text-foreground">
                      {crumb.label}
                    </Link>
                  ) : (
                    <span aria-current={index === breadcrumb.length - 1 ? "page" : undefined}>
                      {crumb.label}
                    </span>
                  )}
                </li>
              ))}
            </ol>
          </nav>
        )}
        <div className="flex flex-wrap items-center gap-2.5">
          <h1 className="text-[26px] leading-8 font-bold tracking-[-0.01em] [overflow-wrap:anywhere]">
            {title}
          </h1>
          {pills}
        </div>
        {meta && (
          <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[13px] text-muted-foreground">{meta}</div>
        )}
      </div>
      {hasActions && (
        <div data-page-actions className="flex flex-wrap gap-2">
          {actions?.secondary?.map((action) => (
            <ActionButton key={action.label} action={action} />
          ))}
          {actions?.primary && <ActionButton action={actions.primary} primary />}
          {actions?.menu && <ActionsMenu label="More actions" items={actions.menu} />}
        </div>
      )}
    </div>
  );
}

function ActionButton({ action, primary = false }: { action: Action; primary?: boolean }) {
  const hydrated = useHydrated();
  const variant = primary ? "default" : "outline";
  const className = "h-9 gap-1.5 px-3.5 font-semibold";
  const marks = primary ? { "data-primary-action": "" } : {};

  if (action.href && !action.disabled) {
    if (/^https?:\/\//.test(action.href)) {
      return (
        <a
          href={action.href}
          target="_blank"
          rel="noreferrer"
          className={cn(buttonVariants({ variant }), className)}
          {...marks}
        >
          {action.label}
          <ArrowUpRight aria-hidden />
        </a>
      );
    }
    return (
      <Link href={action.href} className={cn(buttonVariants({ variant }), className)} {...marks}>
        {action.label}
      </Link>
    );
  }
  return (
    <Button
      type="button"
      variant={variant}
      className={className}
      // Disabled until hydrated, so an early click is not silently lost.
      disabled={!hydrated || action.disabled || !action.onClick}
      onClick={action.onClick}
      {...marks}
    >
      {action.label}
    </Button>
  );
}
