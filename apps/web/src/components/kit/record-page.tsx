import type { ReactNode } from "react";
import { PageBar, type PageBarProps } from "./page-bar";
import { RecordHeader, type RecordHeaderProps } from "./record-header";
import { RecordTabs, type RecordTab } from "./record-tabs";

/**
 * The Record page template: the page bar, then the record header with its tabs
 * (the overview first, Settings last), then the open tab. Use it in a layout, so
 * the bar, header and tabs stay while the tabs' pages change.
 *
 * Without a record header (Team settings), the bar's last crumb is the page's
 * heading and the tabs sit directly under it.
 */
export function RecordPage({
  bar,
  header,
  tabs,
  children,
}: {
  bar: PageBarProps;
  header?: Omit<RecordHeaderProps, "tabs">;
  tabs?: RecordTab[];
  children: ReactNode;
}) {
  return (
    <div className="flex flex-1 flex-col">
      <PageBar {...bar} heading={!header} />
      {header ? (
        <RecordHeader {...header} tabs={tabs} />
      ) : (
        tabs && (
          <div data-record-header className="-mx-(--inset) border-b px-(--inset) pt-1.5">
            <RecordTabs tabs={tabs} />
          </div>
        )
      )}
      {children}
    </div>
  );
}
