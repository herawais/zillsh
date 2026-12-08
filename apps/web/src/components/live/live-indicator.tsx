"use client";

import { cn } from "@/lib/utils";
import { useLiveStatus } from "./use-live-events";

/**
 * The header's word for the live connection: a pulsing green dot and "Live"
 * while connected, a grey one and "Reconnecting" once it has been down for 2
 * seconds, nothing outside a team.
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
        "flex items-center gap-1.5 text-xs font-semibold whitespace-nowrap",
        live ? "text-status-good-text" : "text-muted-foreground",
      )}
    >
      <span
        aria-hidden
        className={cn(
          "size-2 rounded-full",
          live ? "bg-status-good motion-safe:animate-live-pulse" : "bg-status-neutral",
        )}
      />
      {live ? "Live" : "Reconnecting"}
    </span>
  );
}
