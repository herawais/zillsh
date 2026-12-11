"use client";

import { LayoutGrid, List } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useHydrated } from "@/hooks/use-hydrated";
import { rememberInstancesView, type InstancesView } from "@/lib/instances-view";

/**
 * The Instances list's view, in its page bar: a 28px switch of two icons. Cards
 * puts ?view=cards in the URL; the list, the default, takes it out. Either is
 * kept as the last choice, which a URL without ?view= opens.
 */
export function InstancesViewSwitch({ view }: { view: InstancesView }) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const hydrated = useHydrated();

  function choose(next: InstancesView) {
    rememberInstancesView(next);
    const query = new URLSearchParams(params);
    if (next === "cards") query.set("view", "cards");
    else query.delete("view");
    const search = query.toString();
    // Cards from the cookie, at a URL without ?view=: the URL stays, the page renders anew.
    if (search === params.toString()) router.refresh();
    else router.replace(search ? `${pathname}?${search}` : pathname, { scroll: false });
  }

  return (
    <ToggleGroup
      aria-label="View"
      variant="outline"
      spacing={0}
      value={[view]}
      disabled={!hydrated}
      onValueChange={(value) => {
        const next = value[0] as InstancesView | undefined;
        if (next && next !== view) choose(next);
      }}
    >
      <ToggleGroupItem value="list" aria-label="List" title="List" className="w-7 px-0">
        <List aria-hidden />
      </ToggleGroupItem>
      <ToggleGroupItem value="cards" aria-label="Cards" title="Cards" className="w-7 px-0">
        <LayoutGrid aria-hidden />
      </ToggleGroupItem>
    </ToggleGroup>
  );
}
