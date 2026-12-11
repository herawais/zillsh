"use client";

import { Keyboard, LogOut } from "lucide-react";
import { useTheme } from "next-themes";
import { useSidebar } from "@/components/kit/shell";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";

/** The sidebar's user menu, at its foot: who is logged in, the theme, the keyboard shortcuts, and logging out. */
export function UserMenu({ name, email }: { name: string; email: string }) {
  const hydrated = useHydrated();
  const { theme, setTheme } = useTheme();
  const shell = useSidebar();

  async function logOut() {
    await api.POST("/auth/logout");
    // A full page load, not router.replace(): only that clears the whole client
    // cache, so nothing of this user's pages stays in memory after logout.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/login");
  }

  return (
    <DropdownMenu>
      {/* Disabled until hydrated, so an early click is not silently lost. */}
      <DropdownMenuTrigger
        render={<Button variant="ghost" size="icon" className="rounded-full" />}
        aria-label={name}
        title={name}
        disabled={!hydrated}
      >
        <span
          aria-hidden
          className="flex size-6 items-center justify-center rounded-full bg-selected text-xs font-semibold text-foreground"
        >
          {name.trim().charAt(0).toUpperCase() || "?"}
        </span>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" className="w-auto min-w-56">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="text-sm text-foreground">
            {name}
            <span className="block text-xs font-normal text-muted-foreground">{email}</span>
          </DropdownMenuLabel>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        <DropdownMenuGroup>
          <DropdownMenuLabel>Theme</DropdownMenuLabel>
          <DropdownMenuRadioGroup value={theme} onValueChange={(value) => setTheme(String(value))}>
            <DropdownMenuRadioItem value="light">Light</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="dark">Dark</DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="system">System</DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </DropdownMenuGroup>
        <DropdownMenuSeparator />
        {shell && (
          <DropdownMenuItem onClick={() => shell.setShortcutsOpen(true)}>
            <Keyboard />
            Keyboard shortcuts
            <DropdownMenuShortcut>?</DropdownMenuShortcut>
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={logOut}>
          <LogOut />
          Log out
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
