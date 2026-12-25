"use client";

import {
  Activity,
  ArrowUpRight,
  Bell,
  Boxes,
  CornerDownRight,
  HardDrive,
  Info,
  KeyRound,
  LayoutDashboard,
  Plug,
  Plus,
  Server,
  Settings,
  UserRound,
  Users,
  type LucideIcon,
} from "lucide-react";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { MenuItem } from "@/components/kit/actions-menu";
import { useCurrentPageActions } from "@/components/kit/commands";
import { useSidebar } from "@/components/kit/shell";
import { goToPath, Keys, ShortcutsDialog, useShortcuts } from "@/components/kit/shortcuts";
import { serverStatus, StatusGlyph, statusWords } from "@/components/kit/status-pill";
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from "@/components/ui/command";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";
import { CLUSTER_PLACE } from "@/lib/cluster";
import { PROVIDER_NAMES } from "@/lib/providers";
import { canManageInstances, canManageIntegrations, canManageServers, canManageSubmoduleKeys, type Role } from "@/lib/roles";
import { cn } from "@/lib/utils";

type Instance = components["schemas"]["InstanceDto"];
type Server = components["schemas"]["ServerSummaryDto"];

/** One of the user's teams, with their role in it. */
export type MenuTeam = { id: string; name: string; role: Role };

/** The menu searches this long after the last key. */
export const SEARCH_DEBOUNCE_MS = 150;
/** At most this many instances, and servers, from the API's search. */
export const INSTANCES_SHOWN = 8;
export const SERVERS_SHOWN = 5;

/** A result: what it shows, and what choosing it does. */
export type Entry = {
  /** Unique in the menu: cmdk tells results apart by it. */
  id: string;
  label: string;
  /** Ink 2 words after the label: an instance's version and server. */
  detail?: string;
  /** Words it also matches, not shown: an instance's host name. */
  keywords?: string;
  icon: LucideIcon;
  /** A status word, shown as its glyph. */
  status?: string;
  /** Its shortcut, as hints at its end; `then` for a sequence (G then I). */
  keys?: string[];
  then?: boolean;
  disabled?: boolean;
  destructive?: boolean;
  /** A page of the dashboard, or elsewhere (in a new tab); or a button's own handler. */
  href?: string;
  onClick?: () => void;
};

export type Group = { heading: string; entries: Entry[] };

/** What the API's search found for `query` in a team. */
export type Found = { teamId: string; query: string; instances: Instance[]; servers: Server[] };

/** Whether every word of the query is in the entry's label, detail or keywords, in any case. */
export function matches(entry: Pick<Entry, "label" | "detail" | "keywords">, query: string): boolean {
  const text = [entry.label, entry.detail, entry.keywords].filter(Boolean).join(" ").toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => text.includes(word));
}

const external = (href: string) => /^https?:\/\//.test(href);

/** An action's own icon, or one that says where it leads. */
function iconOf(action: MenuItem): LucideIcon {
  if (action.icon) return action.icon;
  if (action.href && external(action.href)) return ArrowUpRight;
  if (action.href?.endsWith("/new")) return Plus;
  return CornerDownRight;
}

/**
 * The team's pages, as the sidebar and Settings' tabs offer them, each with its
 * `G` shortcut where it has one; then New instance and Add server, for the roles
 * that may create them.
 */
export function goToEntries(teamId: string, role: Role | undefined): Entry[] {
  const base = `/teams/${teamId}`;
  const settings = (tab: string, label: string, icon: LucideIcon): Entry => ({
    id: `go:settings:${tab}`,
    label,
    detail: "Settings",
    icon,
    href: `${base}/settings/${tab}`,
  });
  const entries: (Entry | false)[] = [
    { id: "go:overview", label: "Overview", icon: LayoutDashboard, href: goToPath(teamId, "overview"), keys: ["G", "O"] },
    { id: "go:instances", label: "Instances", icon: Boxes, href: goToPath(teamId, "instances"), keys: ["G", "I"] },
    { id: "go:servers", label: "Servers", icon: Server, href: goToPath(teamId, "servers"), keys: ["G", "S"] },
    { id: "go:activity", label: "Activity", icon: Activity, href: goToPath(teamId, "activity"), keys: ["G", "A"] },
    { id: "go:settings", label: "Settings", icon: Settings, href: goToPath(teamId, "settings"), keys: ["G", "T"] },
    settings("members", "Members", UserRound),
    settings("backup-storage", "Backup storages", HardDrive),
    // Its tab is for owners and admins only, as the API's integrations are (T-104).
    role !== undefined && canManageIntegrations(role) && settings("integrations", "Integrations", Plug),
    role !== undefined && canManageSubmoduleKeys(role) && settings("submodule-keys", "Submodule keys", KeyRound),
    settings("notifications", "Notifications", Bell),
    { id: "go:about", label: "About", icon: Info, href: `${base}/about` },
    role !== undefined &&
      canManageInstances(role) && { id: "go:new-instance", label: "New instance", icon: Plus, href: `${base}/instances/new` },
    role !== undefined &&
      canManageServers(role) && { id: "go:add-server", label: "Add server", icon: Plus, href: `${base}/servers/new` },
  ];
  return entries
    .filter((entry) => entry !== false)
    .map((entry) => (entry.keys ? { ...entry, then: true } : entry));
}

/**
 * The menu's groups, in this order, each left out when nothing in it matches:
 *
 * 1. Actions: the current page's (its header's, which the page offers for the
 *    user's role), destructive ones last.
 * 2. Go to: the team's pages, and New instance and Add server for those allowed;
 *    not one the page's actions already offer.
 * 3. Instances, 4. Servers: what the API's search found. Results of an older
 *    search stay while the next one loads, if their name or host name matches
 *    the new words, so Enter never opens one the new search would not find.
 * 5. Teams: the user's other teams.
 */
export function commandGroups({
  query,
  actions,
  teamId,
  role,
  teams,
  found,
}: {
  query: string;
  actions: MenuItem[];
  teamId?: string;
  role?: Role;
  teams: MenuTeam[];
  found?: Found;
}): Group[] {
  const actionEntries: Entry[] = actions.map((action, index) => ({
    id: `action:${index}:${action.label}`,
    label: action.label,
    // A disabled action says why, as its button and its menu item do.
    detail: action.disabled ? action.reason : undefined,
    icon: iconOf(action),
    keys: action.shortcut ? [action.shortcut] : undefined,
    disabled: action.disabled,
    destructive: action.destructive,
    href: action.href,
    onClick: action.onClick,
  }));
  const offered = new Set(actions.map((action) => action.href).filter(Boolean));
  const goTo = teamId ? goToEntries(teamId, role).filter((entry) => !offered.has(entry.href)) : [];

  const results = teamId && found?.teamId === teamId ? found : undefined;
  const current = results?.query === query.trim();
  // An older search's results stay only if the API would find them too: by name or host name.
  const fromSearch = (entries: Entry[]) =>
    current ? entries : entries.filter(({ label, keywords }) => matches({ label, keywords }, query));
  const instances = fromSearch(
    (results?.instances ?? []).map((instance) => ({
      id: `instance:${instance.id}`,
      label: instance.name,
      detail: `${instance.odooVersion}, ${instance.serverName}`,
      keywords: instance.hostname,
      icon: Boxes,
      status: statusWords.instance[instance.status],
      href: `/teams/${teamId}/instances/${instance.id}`,
    })),
  );
  const servers = fromSearch(
    (results?.servers ?? []).map((server) => ({
      id: `server:${server.id}`,
      label: server.name,
      // A server Zillsh is creating has no address yet: its provider says where it will be.
      detail: server.host
        ? `${server.user}@${server.host}`
        : server.kind === "cluster"
          ? CLUSTER_PLACE
          : server.provider
            ? PROVIDER_NAMES[server.provider]
            : undefined,
      keywords: server.host ?? undefined,
      icon: Server,
      status: serverStatus(server),
      href: `/teams/${teamId}/servers/${server.id}`,
    })),
  );
  const otherTeams: Entry[] = teams
    .filter((team) => team.id !== teamId)
    .map((team) => ({ id: `team:${team.id}`, label: team.name, icon: Users, href: `/teams/${team.id}` }));

  const groups: Group[] = [
    // By label: a disabled action's reason is not what someone searches for.
    { heading: "Actions", entries: actionEntries.filter((entry) => matches({ label: entry.label }, query)) },
    { heading: "Go to", entries: goTo.filter((entry) => matches(entry, query)) },
    { heading: "Instances", entries: instances },
    { heading: "Servers", entries: servers },
    { heading: "Teams", entries: otherTeams.filter((entry) => matches(entry, query)) },
  ];
  return groups.filter((group) => group.entries.length > 0);
}

/**
 * ⌘K: the command menu, from anywhere in the app, and the shortcuts. It jumps to
 * a page, an instance, a server or a team, and runs the current page's actions
 * (what its header offers, kit/commands.tsx). Instances and servers come from
 * the list endpoints' search (`q`), 150ms after the last key. Arrow keys move,
 * Enter runs, Esc closes and returns focus to where it was.
 *
 * It also listens for the shortcuts (kit/shortcuts.tsx): `G` then a key, a page
 * action's own key such as `C`, and `?`, which opens the shortcuts dialog.
 * `teams` are the user's, with their role in each.
 */
export function CommandMenu({ teams }: { teams: MenuTeam[] }) {
  const shell = useSidebar();
  const router = useRouter();
  const { teamId } = useParams<{ teamId?: string }>();
  const role = teams.find((team) => team.id === teamId)?.role;
  const actions = useCurrentPageActions();
  const open = shell?.searchOpen ?? false;

  const [search, setSearch] = useState("");
  const [query, setQuery] = useState(""); // the search, once it has settled
  const [found, setFound] = useState<Found>();
  const debounce = useRef<ReturnType<typeof setTimeout>>(undefined);
  // A button's handler waits until the menu has closed: it may open a dialog of its own.
  const chosen = useRef<() => void>(undefined);

  function go(href: string) {
    if (external(href)) window.open(href, "_blank", "noopener,noreferrer");
    else router.push(href);
  }

  function choose(entry: Entry) {
    shell?.setSearchOpen(false);
    if (entry.onClick) chosen.current = entry.onClick;
    else if (entry.href) go(entry.href);
  }

  useShortcuts({
    menu: () => (open ? shell?.setSearchOpen(false) : shell?.openSearch()),
    go: (to) => {
      if (!teamId) return false;
      router.push(goToPath(teamId, to));
      return true;
    },
    action: (key) => {
      const action = actions.find((item) => item.shortcut?.toUpperCase() === key && !item.disabled);
      if (!action) return false;
      if (action.onClick) action.onClick();
      else if (action.href) go(action.href);
      return true;
    },
    help: () => shell?.setShortcutsOpen(true),
  });

  useEffect(() => {
    if (!open || !teamId) return;
    let current = true;
    const path = { teamId };
    const q = query || undefined;
    Promise.all([
      api.GET("/teams/{teamId}/instances", { params: { path, query: { q, limit: INSTANCES_SHOWN } } }),
      api.GET("/teams/{teamId}/servers", { params: { path, query: { q, limit: SERVERS_SHOWN } } }),
    ])
      .then(([instances, servers]) => {
        if (current) setFound({ teamId, query, instances: instances.data ?? [], servers: servers.data ?? [] });
      })
      .catch(() => {}); // the menu still offers the rest
    return () => {
      current = false;
    };
  }, [open, teamId, query]);

  useEffect(() => () => clearTimeout(debounce.current), []);

  function onSearch(value: string) {
    setSearch(value);
    clearTimeout(debounce.current);
    debounce.current = setTimeout(() => setQuery(value.trim()), SEARCH_DEBOUNCE_MS);
  }

  function closed() {
    clearTimeout(debounce.current);
    setSearch("");
    setQuery("");
    const run = chosen.current;
    chosen.current = undefined;
    // After the menu has left the page and given focus back, so a dialog the
    // handler opens returns focus there too when it closes.
    if (run) setTimeout(run);
  }

  const groups = commandGroups({ query: search, actions, teamId, role, teams, found });
  const searching = Boolean(teamId) && (found?.teamId !== teamId || found?.query !== search.trim());

  return (
    <>
      <CommandDialog
        title="Command menu"
        open={open}
        onOpenChange={(next) => (next ? shell?.openSearch() : shell?.setSearchOpen(false))}
        onOpenChangeComplete={(next) => !next && closed()}
      >
        <Command shouldFilter={false} label="Search or jump to…">
          <CommandInput placeholder="Search or jump to…" value={search} onValueChange={onSearch} />
          <CommandList label="Results">
            {groups.length === 0 && <CommandEmpty>{searching ? "Searching…" : "No results."}</CommandEmpty>}
            {groups.map((group) => (
              <CommandGroup key={group.heading} heading={group.heading} value={group.heading}>
                {group.entries.map((entry) => (
                  <Result key={entry.id} entry={entry} onSelect={() => choose(entry)} />
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </CommandDialog>
      {shell && <ShortcutsDialog open={shell.shortcutsOpen} onOpenChange={shell.setShortcutsOpen} />}
    </>
  );
}

/** A 32px result: its icon, words and detail, then its status glyph or shortcut. */
function Result({ entry, onSelect }: { entry: Entry; onSelect(): void }) {
  const Icon = entry.icon;
  return (
    <CommandItem
      value={entry.id}
      disabled={entry.disabled}
      onSelect={onSelect}
      className={cn(entry.destructive && "text-destructive")}
    >
      <Icon aria-hidden className={cn("size-4", entry.destructive ? "text-destructive" : "text-muted-foreground")} />
      <span className="min-w-0 truncate">{entry.label}</span>
      {entry.detail && <span className="min-w-0 truncate text-muted-foreground">{entry.detail}</span>}
      {(entry.status || entry.keys) && (
        <CommandShortcut>
          {entry.status && <StatusGlyph status={entry.status} />}
          {entry.keys && <Keys keys={entry.keys} then={entry.then} />}
        </CommandShortcut>
      )}
    </CommandItem>
  );
}
