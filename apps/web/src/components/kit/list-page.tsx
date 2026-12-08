import type { ReactNode } from "react";
import { PageHeader, type PageHeaderProps } from "./page-header";

/**
 * The List page template: the page header, then the list toolbar, then the
 * list. A list that filters in the browser renders its own ListToolbar first
 * in `children`, since the search and the rows share its state.
 */
export function ListPage({
  header,
  toolbar,
  children,
}: {
  header: PageHeaderProps;
  toolbar?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-5">
      <PageHeader {...header} />
      {toolbar}
      {children}
    </div>
  );
}
