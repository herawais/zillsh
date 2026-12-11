"use client";

import { cn } from "@/lib/utils";
import { useLiveStatus } from "./use-live-events";

/**
 * The sidebar's word for the live connection, at its foot: a pulsing green dot
 * and "Live" while connected, a grey one and "Reconnecting" once it has been down
 * for 2 seconds, nothing outside a team. A collapsed sidebar shows the dot alone.
 */
export function LiveIndicator() {
  const status = useLiveStatus();
  if (!status) return null;
  const live = status === "live";
  return (
    <span
      role="status"
      title={live ? "Changes show as they happen" : "The connection was lost; trying again"}
      className={cn(
        "flex min-w-0 items-center gap-1.5 px-1.5 text-xs font-medium whitespace-nowrap lg:collapsed:justify-center lg:collapsed:px-0",
        live ? "text-status-good-text" : "text-muted-foreground",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "size-2 shrink-0 rounded-full",
          live ? "bg-status-good motion-safe:animate-live-pulse" : "bg-status-neutral",
        )}
      />
      <span className="truncate lg:collapsed:sr-only">{live ? "Live" : "Reconnecting"}</span>
    </span>
  );
}
