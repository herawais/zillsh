import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { RecordTabs, type RecordTab } from "./record-tabs";

/** One property of a record, on its header's properties line: an icon and a value, named for screen readers and on hover. */
export type RecordProperty = { icon: LucideIcon; label: string; value: ReactNode };

export type RecordHeaderProps = {
  /** The record's name: its page's heading. */
  title: string;
  /** Status and tags (Production, edition), beside the name. */
  pills?: ReactNode;
  /** Its version, server, host name…, each an icon and a value, 16px apart. */
  properties?: RecordProperty[];
  tabs?: RecordTab[];
};

/**
 * Under the page bar on a record's page (an instance, a server): the name at
 * Title with its pills, a properties line in Small, Ink 2, then the record's
 * tabs. It scrolls away; the page bar stays.
 */
export function RecordHeader({ title, pills, properties, tabs }: RecordHeaderProps) {
  return (
    <div data-record-header className="-mx-(--inset) flex flex-col gap-1.5 border-b px-(--inset) pt-5 data-[tabs=false]:pb-5" data-tabs={Boolean(tabs?.length)}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <h1 className="text-title [overflow-wrap:anywhere]">{title}</h1>
        {pills && <div className="flex flex-wrap items-center gap-2">{pills}</div>}
      </div>
      {properties && properties.length > 0 && (
        <dl aria-label="Properties" className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          {properties.map(({ icon: Icon, label, value }) => (
            <div key={label} title={label} className="flex min-w-0 items-center gap-1.5">
              <dt>
                <Icon aria-hidden className="size-3.5 shrink-0" />
                <span className="sr-only">{label}</span>
              </dt>
              <dd className="min-w-0 truncate">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {tabs && tabs.length > 0 && <RecordTabs tabs={tabs} className="mt-2.5" />}
    </div>
  );
}
