"use client";

import { createContext, useContext, useEffect, useId, useState, useSyncExternalStore, type ReactNode } from "react";
import type { MenuItem } from "./actions-menu";

/**
 * The current page's actions, as the command menu offers them: what its page bar
 * shows (the secondary actions, the primary one, then its "⋯" menu), and what a
 * record adds (an instance's Open shell). Each is the button's own entry, so a
 * command runs exactly what its button runs, confirmations included.
 */
type Registry = {
  set(id: string, items: MenuItem[]): void;
  remove(id: string): void;
  subscribe(listener: () => void): () => void;
  snapshot(): MenuItem[];
};

const EMPTY: MenuItem[] = [];

function createRegistry(): Registry {
  // In the order they were first offered: a page bar's before its record's own.
  const entries = new Map<string, MenuItem[]>();
  const listeners = new Set<() => void>();
  let snapshot = EMPTY;
  const changed = () => {
    snapshot = [...entries.values()].flat();
    for (const listener of listeners) listener();
  };
  return {
    set(id, items) {
      entries.set(id, items);
      changed();
    },
    remove(id) {
      if (entries.delete(id)) changed();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    snapshot: () => snapshot,
  };
}

const CommandsContext = createContext<Registry | null>(null);

/** Around the shell: where pages offer their actions to the command menu and the shortcuts. */
export function CommandsProvider({ children }: { children: ReactNode }) {
  const [registry] = useState(createRegistry);
  return <CommandsContext.Provider value={registry}>{children}</CommandsContext.Provider>;
}

/**
 * Offers `items` to the command menu as this page's actions while the caller is
 * shown. A page Next.js keeps hidden after a navigation runs no effects, so its
 * actions leave with it. The page bar offers its own; a record adds what is not
 * in its bar. Does nothing outside the shell (a unit test of a page part).
 */
export function usePageActions(items: MenuItem[]) {
  const registry = useContext(CommandsContext);
  const id = useId();
  // After every render: the items' handlers close over the page's latest state.
  useEffect(() => registry?.set(id, items));
  useEffect(() => () => registry?.remove(id), [registry, id]);
}

/** The actions the shown page offers, in its order, destructive ones last. */
export function useCurrentPageActions(): MenuItem[] {
  const registry = useContext(CommandsContext);
  const items = useSyncExternalStore(
    registry?.subscribe ?? noSubscription,
    registry?.snapshot ?? empty,
    empty,
  );
  return orderOf(items);
}

const noSubscription = () => () => {};
const empty = () => EMPTY;

/** Destructive actions last, as in a "⋯" menu; the rest keep their order. */
export function orderOf(items: MenuItem[]): MenuItem[] {
  return [...items.filter((item) => !item.destructive), ...items.filter((item) => item.destructive)];
}
