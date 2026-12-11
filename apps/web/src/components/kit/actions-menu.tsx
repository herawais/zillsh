"use client";

import { Ellipsis, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLinkItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useHydrated } from "@/hooks/use-hydrated";

/**
 * Something a page or a row lets you do: a link (`href`, absolute ones open in a
 * new tab) or a button (`onClick`). From a server component only `href` and
 * `shortcut` work, since functions cannot cross into client components.
 *
 * The page bar offers its actions to the command menu too (kit/commands.tsx),
 * which runs the same `onClick` or opens the same `href`. `icon` shows in menus
 * and the command menu, not on the bar's buttons. `shortcut` is a single key that
 * runs the action on its page (`C` for New instance), shown as a hint in menus and
 * the command menu; the key itself is handled by kit/shortcuts.tsx.
 */
export type Action = {
  label: string;
  onClick?: () => void;
  href?: string;
  disabled?: boolean;
  icon?: LucideIcon;
  shortcut?: string;
};

/**
 * An entry of a "⋯" menu, 28px, with an icon and an optional shortcut hint.
 * Destructive entries always come last, in red, after a separator.
 */
export type MenuItem = Action & { destructive?: boolean };

/**
 * The "⋯" menu: of a page bar, at the end of a list row, or at the top right
 * of a card. 28px, like every button. Renders nothing without items. `label` names the button, for
 * example "Actions for web-1".
 */
export function ActionsMenu({
  label,
  items,
  appearance = "outline",
}: {
  label: string;
  items: MenuItem[];
  /** "outline" in a page bar, "ghost" in a list row or card. */
  appearance?: "outline" | "ghost";
}) {
  const hydrated = useHydrated();
  if (items.length === 0) return null;
  const safe = items.filter((item) => !item.destructive);
  const destructive = items.filter((item) => item.destructive);

  return (
    <DropdownMenu>
      {/* Disabled until hydrated, so an early click is not silently lost. */}
      <DropdownMenuTrigger
        render={<Button variant={appearance} size="icon" className="text-muted-foreground" />}
        aria-label={label}
        disabled={!hydrated}
      >
        <Ellipsis />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        {safe.map((item) => (
          <Entry key={item.label} item={item} />
        ))}
        {safe.length > 0 && destructive.length > 0 && <DropdownMenuSeparator />}
        {destructive.map((item) => (
          <Entry key={item.label} item={item} />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Entry({ item }: { item: MenuItem }) {
  const Icon = item.icon;
  const content = (
    <>
      {Icon && <Icon aria-hidden className="text-muted-foreground group-data-[variant=destructive]/dropdown-menu-item:text-current" />}
      {item.label}
      {item.shortcut && <DropdownMenuShortcut>{item.shortcut}</DropdownMenuShortcut>}
    </>
  );
  const marks = item.destructive ? { "data-destructive": "" } : {};
  if (item.href && !item.disabled) {
    const external = /^https?:\/\//.test(item.href);
    return (
      <DropdownMenuLinkItem
        className={item.destructive ? "text-destructive" : undefined}
        render={
          external ? (
            <a href={item.href} target="_blank" rel="noreferrer" />
          ) : (
            <Link href={item.href} />
          )
        }
        {...marks}
      >
        {content}
      </DropdownMenuLinkItem>
    );
  }
  return (
    <DropdownMenuItem
      variant={item.destructive ? "destructive" : "default"}
      disabled={item.disabled}
      onClick={item.onClick}
      {...marks}
    >
      {content}
    </DropdownMenuItem>
  );
}
