"use client";

import { Ellipsis } from "lucide-react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLinkItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useHydrated } from "@/hooks/use-hydrated";

/**
 * Something a page or a row lets you do: a link (`href`, absolute ones open in a
 * new tab) or a button (`onClick`). From a server component only `href` works,
 * since functions cannot cross into client components.
 */
export type Action = { label: string; onClick?: () => void; href?: string; disabled?: boolean };

/** An entry of a "⋯" menu. Destructive entries always come last, in red, after a separator. */
export type MenuItem = Action & { destructive?: boolean };

/**
 * The "⋯" menu: of a page header, at the end of a list row, or at the top right
 * of a card. Renders nothing without items. `label` names the button, for
 * example "Actions for web-1".
 */
export function ActionsMenu({
  label,
  items,
  appearance = "outline",
}: {
  label: string;
  items: MenuItem[];
  /** "outline" in a page header, "ghost" in a list row or card. */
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
        render={<Button variant={appearance} size="icon-lg" className="text-muted-foreground" />}
        aria-label={label}
        disabled={!hydrated}
      >
        <Ellipsis />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56 p-1.5">
        {safe.map((item) => (
          <Entry key={item.label} item={item} />
        ))}
        {safe.length > 0 && destructive.length > 0 && <DropdownMenuSeparator className="my-1.5" />}
        {destructive.map((item) => (
          <Entry key={item.label} item={item} />
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function Entry({ item }: { item: MenuItem }) {
  const className = "h-9 px-2.5";
  const marks = item.destructive ? { "data-destructive": "" } : {};
  if (item.href && !item.disabled) {
    const external = /^https?:\/\//.test(item.href);
    return (
      <DropdownMenuLinkItem
        className={item.destructive ? `${className} text-destructive` : className}
        render={
          external ? (
            <a href={item.href} target="_blank" rel="noreferrer" />
          ) : (
            <Link href={item.href} />
          )
        }
        {...marks}
      >
        {item.label}
      </DropdownMenuLinkItem>
    );
  }
  return (
    <DropdownMenuItem
      className={item.destructive ? `${className} font-medium` : className}
      variant={item.destructive ? "destructive" : "default"}
      disabled={item.disabled}
      onClick={item.onClick}
      {...marks}
    >
      {item.label}
    </DropdownMenuItem>
  );
}
