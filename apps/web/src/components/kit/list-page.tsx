import type { ReactNode } from "react";
import { PageBar, type PageBarProps } from "./page-bar";

/**
 * The List page template: the page bar, whose last crumb is the page's only
 * title, then the list toolbar, then the list, each a band edge to edge. A list
 * that filters in the browser renders its own ListToolbar first in `children`,
 * since the search and the rows share its state.
 */
export function ListPage({ bar, children }: { bar: PageBarProps; children: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col">
      <PageBar {...bar} heading />
      {children}
    </div>
  );
}
