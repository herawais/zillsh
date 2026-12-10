"use client";

import Link from "next/link";
import { useRef } from "react";
import { toast } from "sonner";
import { Toaster } from "@/components/ui/sonner";
import type { components } from "@/lib/api/schema";
import { useLiveEvents } from "./use-live-events";

type Activity = components["schemas"]["ActivityDto"];

/**
 * The outcomes worth a toast: TOAST_KINDS in docs/api/events.md. Queued kinds and
 * the echoes of a click (production switched, a repository attached or detached)
 * update the page; nothing toasts.
 */
const TOAST_KINDS = new Set<Activity["kind"]>([
  "update.succeeded",
  "update.failed",
  "instance.created",
  "settings.applied",
  "settings.failed",
  "backup.succeeded",
  "backup.failed",
  "restore.succeeded",
  "restore.failed",
  "alert.raised",
  "server.unreachable",
]);

const MAX_TOASTS = 3;

/**
 * Toasts the current team's finished updates, new instances, settings runs, backups and restores and its alerts,
 * each with a link to it, for jobs started in this tab too. At most three: a new
 * one dismisses the oldest.
 */
export function LiveToasts() {
  const shown = useRef<string[]>([]);

  useLiveEvents((event) => {
    if (event.type !== "activity" || !TOAST_KINDS.has(event.activity.kind)) return;
    const { id, kind, message, link } = event.activity;
    const show = kind.endsWith(".succeeded") || kind.endsWith(".applied") ? toast.success : kind.endsWith(".failed") ? toast.error : toast.warning;
    const forget = () => {
      shown.current = shown.current.filter((other) => other !== id);
    };
    // The activity's id as the toast's: a row that arrives twice shows once.
    show(message, {
      id,
      action: link ? (
        <Link
          href={link}
          aria-label={`View ${message}`}
          onClick={() => toast.dismiss(id)}
          className="ml-auto shrink-0 text-[13px] font-semibold text-primary underline-offset-4 hover:underline"
        >
          View
        </Link>
      ) : undefined,
      onDismiss: forget,
      onAutoClose: forget,
    });
    shown.current = [...shown.current.filter((other) => other !== id), id];
    while (shown.current.length > MAX_TOASTS) toast.dismiss(shown.current.shift());
  });

  // Named apart from the header's bell, whose button and list are "Notifications".
  return <Toaster visibleToasts={MAX_TOASTS} containerAriaLabel="Updates" />;
}
