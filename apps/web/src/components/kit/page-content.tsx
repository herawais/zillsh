import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/**
 * Content that is not a band, such as panels, a chart or a notice: 24px under
 * the page bar or the tabs, 24px between its parts. Bands (a toolbar and its
 * list, form sections) go straight under the bar or tabs instead, without it.
 */
export function PageContent({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn("flex min-w-0 flex-col gap-6 py-6", className)}>{children}</div>;
}
