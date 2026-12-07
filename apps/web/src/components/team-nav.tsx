"use client";

import { Check, ChevronsUpDown, FolderGit2, Plus, Server, Settings, Users } from "lucide-react";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuLabel,
  DropdownMenuLinkItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar";
import { useHydrated } from "@/hooks/use-hydrated";

/** The team switcher and the current team's pages. The team comes from the URL. */
export function TeamNav({ teams }: { teams: { id: string; name: string }[] }) {
  const { teamId } = useParams<{ teamId?: string }>();
  const pathname = usePathname();
  const hydrated = useHydrated();
  const { setOpenMobile } = useSidebar();
  const current = teams.find((team) => team.id === teamId);
  const base = current ? `/teams/${current.id}` : undefined;
  const pages = [
    { title: "Servers", icon: Server, href: base && `${base}/servers` },
    { title: "Members", icon: Users, href: base && `${base}/members` },
    { title: "Settings", icon: Settings, href: base && `${base}/settings` },
  ];

  return (
    <>
      <SidebarGroup>
        <DropdownMenu>
          <DropdownMenuTrigger render={<SidebarMenuButton size="lg" />} disabled={!hydrated}>
            {current ? (
              <span className="grid flex-1 text-left leading-tight">
                <span className="text-xs text-muted-foreground">Team</span>{" "}
                <span className="truncate font-medium">{current.name}</span>
              </span>
            ) : (
              <span className="flex-1 text-left">Choose a team</span>
            )}
            <ChevronsUpDown className="ml-auto" />
          </DropdownMenuTrigger>
          <DropdownMenuContent className="min-w-56">
            <DropdownMenuGroup>
              <DropdownMenuLabel>Teams</DropdownMenuLabel>
              {teams.map((team) => (
                <DropdownMenuLinkItem
                  key={team.id}
                  render={<Link href={`/teams/${team.id}`} />}
                  aria-current={team.id === current?.id || undefined}
                >
                  <span className="truncate">{team.name}</span>
                  {team.id === current?.id && <Check className="ml-auto" />}
                </DropdownMenuLinkItem>
              ))}
            </DropdownMenuGroup>
            <DropdownMenuSeparator />
            <DropdownMenuLinkItem render={<Link href="/teams/new" />}>
              <Plus />
              Create team
            </DropdownMenuLinkItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarGroup>
      <SidebarGroup>
        <SidebarMenu>
          <SidebarMenuItem>
            {/* ponytail: a placeholder until projects arrive in M2. */}
            <SidebarMenuButton disabled>
              <FolderGit2 />
              <span>Projects</span>
            </SidebarMenuButton>
          </SidebarMenuItem>
          {pages.map(({ title, icon: Icon, href }) => (
            <SidebarMenuItem key={title}>
              {href ? (
                <SidebarMenuButton
                  render={<Link href={href} onClick={() => setOpenMobile(false)} />}
                  isActive={pathname.startsWith(href)}
                >
                  <Icon />
                  <span>{title}</span>
                </SidebarMenuButton>
              ) : (
                <SidebarMenuButton disabled>
                  <Icon />
                  <span>{title}</span>
                </SidebarMenuButton>
              )}
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroup>
    </>
  );
}
