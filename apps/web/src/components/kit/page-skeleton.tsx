import { Skeleton } from "@/components/ui/skeleton";

/** What a page shows while its data loads: the page bar's shape, then rows across the content width. */
export function PageSkeleton() {
  return (
    <div className="flex w-full flex-1 flex-col" aria-busy>
      <div className="-mx-(--inset) flex h-11 items-center border-b px-(--inset)">
        <Skeleton className="h-4 w-40" />
      </div>
      <SectionSkeleton />
    </div>
  );
}

/** The same for a part of a page, such as a record's tab: rows as wide as the page. */
export function SectionSkeleton() {
  return (
    <div className="flex w-full flex-col gap-3 py-6" aria-busy>
      <Skeleton className="h-4 w-56" />
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-9 w-full" />
      <Skeleton className="h-9 w-full" />
    </div>
  );
}
