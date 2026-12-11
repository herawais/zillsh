"use client";

import { ArrowUpRight } from "lucide-react";
import Link from "next/link";
import { Fragment, type ReactNode } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { useHydrated } from "@/hooks/use-hydrated";
import { cn } from "@/lib/utils";
import { ActionsMenu, type Action, type MenuItem } from "./actions-menu";
import { usePageActions } from "./commands";
import { SidebarMenuButton } from "./shell";

export type Crumb = { label: string; href?: string };

/**
 * Always in this order, at the bar's right end: the secondary actions, the one
 * primary action, then a "⋯" menu with the rest. Delete and remove go only in the
 * menu, as destructive items, which it puts last.
 */
export type PageActions = { primary?: Action; secondary?: Action[]; menu?: MenuItem[] };

export type PageBarProps = {
  /**
   * Down to this page, without the team, which the sidebar shows: "Instances", or
   * "Instances / shop". The last one is this page and has no href.
   */
  breadcrumb: Crumb[];
  /**
   * The last crumb is the page's heading (its h1): on list pages and Settings. A
   * record or form page has its own heading under the bar, so its crumb is not one.
   */
  heading?: boolean;
  /** Before the actions: a control of the page's own, such as the Instances view switch. */
  controls?: ReactNode;
  actions?: PageActions;
};

/**
 * The top of every page, exactly one per page: 44px, sticky, with the breadcrumb on
 * the left (the last crumb is the page's title) and the actions on the right, all
 * 28px. Below 1024px it starts with the button that opens the sidebar. Its
 * content is inset like every band's, so the crumb starts on the page's left line
 * and the last action ends at its right padding. Its actions are the page's
 * actions in the command menu too, in the same order.
 */
export function PageBar({ breadcrumb, heading = true, controls, actions }: PageBarProps) {
  usePageActions([
    ...(actions?.secondary ?? []),
    ...(actions?.primary ? [actions.primary] : []),
    ...(actions?.menu ?? []),
  ]);
  const hasActions = Boolean(controls || actions?.primary || actions?.secondary?.length || actions?.menu?.length);
  const last = breadcrumb.length - 1;

  return (
    <div
      data-page-bar
      className="sticky top-0 z-20 -mx-(--inset) flex h-11 shrink-0 items-center gap-2 border-b bg-background px-(--inset)"
    >
      <SidebarMenuButton />
      <nav aria-label="Breadcrumb" className="min-w-0 flex-1">
        <ol className="flex min-w-0 items-center gap-1.5">
          {breadcrumb.map((crumb, index) => {
            const current = index === last;
            const title = cn("truncate text-emphasis font-semibold text-foreground", current && "min-w-0");
            return (
              <Fragment key={`${index}-${crumb.label}`}>
                {index > 0 && (
                  <li aria-hidden className="shrink-0 text-faint">
                    /
                  </li>
                )}
                <li className={cn("flex", current ? "min-w-0" : "shrink-0")}>
                  {current ? (
                    heading ? (
                      <h1 aria-current="page" className={title}>
                        {crumb.label}
                      </h1>
                    ) : (
                      <span aria-current="page" className={title}>
                        {crumb.label}
                      </span>
                    )
                  ) : crumb.href ? (
                    <Link href={crumb.href} className="text-emphasis text-muted-foreground hover:text-foreground">
                      {crumb.label}
                    </Link>
                  ) : (
                    <span className="text-emphasis text-muted-foreground">{crumb.label}</span>
                  )}
                </li>
              </Fragment>
            );
          })}
        </ol>
      </nav>
      {hasActions && (
        <div data-page-actions className="flex shrink-0 items-center gap-2">
          {controls}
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
  const marks = {
    ...(primary ? { "data-primary-action": "" } : {}),
    ...(action.shortcut ? { "aria-keyshortcuts": action.shortcut } : {}),
  };

  if (action.href && !action.disabled) {
    if (/^https?:\/\//.test(action.href)) {
      return (
        <a href={action.href} target="_blank" rel="noreferrer" className={buttonVariants({ variant })} {...marks}>
          {action.label}
          <ArrowUpRight aria-hidden />
        </a>
      );
    }
    return (
      <Link href={action.href} className={buttonVariants({ variant })} {...marks}>
        {action.label}
      </Link>
    );
  }
  return (
    <Button
      type="button"
      variant={variant}
      // Disabled until hydrated, so an early click is not silently lost.
      disabled={!hydrated || action.disabled || !action.onClick}
      onClick={action.onClick}
      {...marks}
    >
      {action.label}
    </Button>
  );
}
