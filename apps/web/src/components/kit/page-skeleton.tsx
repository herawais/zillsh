import { Skeleton } from "@/components/ui/skeleton";

/** What a page shows while its data loads, at the page's full width: the page header's shape and a block. */
export function PageSkeleton() {
  return (
    <div className="flex w-full flex-col gap-5" aria-busy>
      <div className="flex flex-col gap-2">
        <Skeleton className="h-4 w-40" />
        <Skeleton className="h-8 w-64" />
      </div>
      <Skeleton className="h-64 w-full rounded-xl" />
    </div>
  );
}

/** The same for a part of a page, such as a record's tab: a block as wide as the page. */
export function SectionSkeleton() {
  return <Skeleton className="h-64 w-full rounded-xl" aria-busy />;
}
