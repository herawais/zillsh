import type { ReactNode } from "react";

/**
 * Under the page bar on a form page (New team, New instance, Add server, an
 * invite): the page's heading at Title and one line in Small, Ink 2.
 */
export function PageIntro({ title, description }: { title: string; description?: ReactNode }) {
  return (
    <div data-page-intro className="flex flex-col gap-1 pt-6">
      <h1 className="text-title [overflow-wrap:anywhere]">{title}</h1>
      {description && <p className="text-xs text-muted-foreground">{description}</p>}
    </div>
  );
}
