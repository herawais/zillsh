import type { ReactNode } from "react";
import { PageHeader, type PageHeaderProps } from "./page-header";
import { RecordTabs, type RecordTab } from "./record-tabs";

/**
 * The Record page template: the page header, the record's tabs directly under
 * it (the overview first, Settings last), then the open tab. Use it in a
 * layout, so the header and tabs stay while the tabs' pages change.
 */
export function RecordPage({
  header,
  tabs,
  children,
}: {
  header: PageHeaderProps;
  tabs: RecordTab[];
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-5">
      <PageHeader {...header} />
      <RecordTabs tabs={tabs} />
      {children}
    </div>
  );
}
