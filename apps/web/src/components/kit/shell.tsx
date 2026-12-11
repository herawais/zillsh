"use client";

import { Menu } from "lucide-react";
import { usePathname } from "next/navigation";
import {
  createContext,
  Suspense,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import { useHydrated } from "@/hooks/use-hydrated";
import { readSidebarCollapsed as readCollapsed, SIDEBAR_COOKIE } from "@/lib/sidebar";

const listeners = new Set<() => void>();

/** Keeps the choice for a year, as the team used last is kept, and shows it at once. */
export function setSidebarCollapsed(collapsed: boolean) {
  const secure = window.location.protocol === "https:" ? "; secure" : "";
  document.cookie = `${SIDEBAR_COOKIE}=${collapsed ? "collapsed" : "expanded"}; path=/; max-age=31536000; samesite=lax${secure}`;
  document.documentElement.dataset.sidebar = collapsed ? "collapsed" : "expanded";
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Whether a key press is someone typing: in a field, an editor, the web shell, or inside an open dialog or menu. */
export function typing(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false;
  return (
    target.isContentEditable ||
    ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName) ||
    target.closest(
      '[contenteditable=""], [contenteditable="true"], [contenteditable="plaintext-only"], [role="dialog"], [role="alertdialog"], [role="menu"], .xterm, .cm-editor',
    ) !== null
  );
}

type SidebarState = {
  /** Collapsed to its icons, from 1024px. */
  collapsed: boolean;
  toggleCollapsed(): void;
  /** Below 1024px, the sidebar opened as a sheet over the page. */
  sheetOpen: boolean;
  openSheet(trigger: HTMLElement | null): void;
  closeSheet(): void;
  /** The command menu (⌘K), opened from the top bar's search field or the keyboard. */
  searchOpen: boolean;
  /** Opens the command menu; below 1024px it closes the sheet first, so focus comes back to its button. */
  openSearch(): void;
  setSearchOpen(open: boolean): void;
  /** The keyboard shortcuts dialog (`?`). */
  shortcutsOpen: boolean;
  setShortcutsOpen(open: boolean): void;
};

const SidebarContext = createContext<SidebarState | null>(null);

/** The sidebar's state, or null outside the app's shell (in a unit test of a page part, say). */
export function useSidebar() {
  return useContext(SidebarContext);
}

/**
 * The shell's state, around the sidebar and the page: collapsed or not (kept in a
 * cookie; `[` toggles it), and below 1024px whether it is open as a sheet. While
 * the sheet is open, the page is inert (ShellContent), Escape closes it, and so
 * does any navigation; focus goes back to what opened it. It also says whether
 * the command menu and the shortcuts dialog are open (`CommandMenu` shows both).
 */
export function SidebarProvider({
  sidebar,
  children,
}: {
  sidebar: RefObject<HTMLElement | null>;
  children: ReactNode;
}) {
  const collapsed = useSyncExternalStore(subscribe, readCollapsed, () => false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const trigger = useRef<HTMLElement | null>(null);
  const pathname = useRef<string | null>(null);

  // A navigation closes the sheet: it was open on another page. The first path the
  // shell hears of is no navigation: its boundary may resolve after hydration, once
  // the menu button already works, and the sheet opened meanwhile stays open.
  const onPathname = useCallback((next: string) => {
    if (pathname.current !== null && pathname.current !== next) setSheetOpen(false);
    pathname.current = next;
  }, []);

  // A soft navigation into the app (after logging in) never ran the root layout's script.
  useLayoutEffect(() => {
    document.documentElement.dataset.sidebar = readCollapsed() ? "collapsed" : "expanded";
  }, []);

  const toggleCollapsed = useCallback(() => setSidebarCollapsed(!readCollapsed()), []);
  const closeSheet = useCallback(() => {
    // Committed at once: until then the page, the menu button with it, is inert and
    // can't take focus back.
    flushSync(() => setSheetOpen(false));
    trigger.current?.focus();
    trigger.current = null;
  }, []);
  const openSheet = useCallback((from: HTMLElement | null) => {
    trigger.current = from;
    setSheetOpen(true);
  }, []);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === "Escape" && sheetOpen) {
        // A menu open in the sheet (the team switcher's) closes first.
        if (event.target instanceof HTMLElement && event.target.closest('[role="menu"]')) return;
        event.preventDefault();
        closeSheet();
        return;
      }
      if (event.key !== "[" || typing(event.target)) return;
      event.preventDefault();
      toggleCollapsed();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [sheetOpen, closeSheet, toggleCollapsed]);

  // The sheet takes focus when it opens; the page behind it is inert meanwhile.
  useEffect(() => {
    if (!sheetOpen) return;
    sidebar.current?.querySelector<HTMLElement>("button, a[href]")?.focus();
    const wide = window.matchMedia("(min-width: 1024px)");
    const onWide = () => wide.matches && setSheetOpen(false);
    wide.addEventListener("change", onWide);
    return () => wide.removeEventListener("change", onWide);
  }, [sheetOpen, sidebar]);

  const openSearch = useCallback(() => {
    if (sheetOpen) closeSheet();
    setSearchOpen(true);
  }, [sheetOpen, closeSheet]);

  const state: SidebarState = {
    collapsed,
    toggleCollapsed,
    sheetOpen,
    openSheet,
    closeSheet,
    searchOpen,
    openSearch,
    setSearchOpen,
    shortcutsOpen,
    setShortcutsOpen,
  };
  return (
    <SidebarContext.Provider value={state}>
      {/* The URL is known only at request time: read behind a boundary, so the shell prerenders. */}
      <Suspense>
        <Pathname onChange={onPathname} />
      </Suspense>
      {children}
    </SidebarContext.Provider>
  );
}

/** Tells the shell the page's path, and again after each navigation. */
function Pathname({ onChange }: { onChange: (pathname: string) => void }) {
  const pathname = usePathname();
  useEffect(() => onChange(pathname), [pathname, onChange]);
  return null;
}

/**
 * The content area beside the sidebar: the top bar, then the page. Inert while the
 * sidebar is open as a sheet over it. It sets `--inset`, 24px, or 16px below 768px:
 * the top bar and every band of the page (the page bar, a list, a form section)
 * span its full width and inset their content by it.
 */
export function ShellContent({ children }: { children: ReactNode }) {
  const sheetOpen = useSidebar()?.sheetOpen ?? false;
  return (
    <div
      data-content
      inert={sheetOpen}
      className="flex min-w-0 flex-1 flex-col [--inset:--spacing(4)] md:[--inset:--spacing(6)]"
    >
      {children}
    </div>
  );
}

/** At the start of the top bar below 1024px: opens the sidebar as a sheet. */
export function SidebarMenuButton() {
  const sidebar = useSidebar();
  const hydrated = useHydrated();
  if (!sidebar) return null;
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="-ml-1.5 text-muted-foreground lg:hidden"
      aria-label="Open navigation"
      aria-controls="sidebar"
      aria-expanded={sidebar.sheetOpen}
      disabled={!hydrated}
      onClick={(event) => sidebar.openSheet(event.currentTarget)}
    >
      <Menu />
    </Button>
  );
}
