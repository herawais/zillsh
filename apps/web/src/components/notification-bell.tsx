"use client";

import { Bell, CircleAlert, CircleCheck, Info, OctagonAlert, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";

type Notification = components["schemas"]["NotificationDto"];
type List = components["schemas"]["NotificationListDto"] & { teamId: string };

// The severity in words and with an icon, not by color alone.
const severities: Record<Notification["severity"], { label: string; icon: LucideIcon; tone: string }> = {
  info: { label: "Info", icon: Info, tone: "text-muted-foreground" },
  warning: { label: "Warning", icon: CircleAlert, tone: "text-status-warning" },
  critical: { label: "Critical", icon: OctagonAlert, tone: "text-status-critical" },
  resolved: { label: "Resolved", icon: CircleCheck, tone: "text-status-good" },
};

const ago = new Intl.RelativeTimeFormat("en", { numeric: "auto" });

function when(iso: string) {
  const minutes = Math.round((new Date(iso).getTime() - Date.now()) / 60_000);
  if (minutes > -60) return ago.format(minutes, "minute");
  if (minutes > -24 * 60) return ago.format(Math.round(minutes / 60), "hour");
  return ago.format(Math.round(minutes / (24 * 60)), "day");
}

/** The current team's notifications: the unread count, the list, and marking them read. */
export function NotificationBell() {
  const { teamId } = useParams<{ teamId?: string }>();
  const hydrated = useHydrated();
  const [list, setList] = useState<List>();
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!teamId) return;
    const { data } = await api
      .GET("/teams/{teamId}/notifications", { params: { path: { teamId } } })
      .catch(() => ({ data: undefined }));
    if (data) setList({ ...data, teamId });
  }, [teamId]);

  useEffect(() => {
    if (!teamId) return;
    const first = setTimeout(load); // after the effect, not inside it
    const timer = setInterval(load, 30_000);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [teamId, load]);

  async function markRead(call: () => Promise<unknown>) {
    setBusy(true);
    await call().catch(() => undefined);
    await load();
    setBusy(false);
  }

  if (!teamId) return null;
  const current = list?.teamId === teamId ? list : undefined;
  const unread = current?.unread ?? 0;

  return (
    <Popover onOpenChange={(open) => open && load()}>
      <PopoverTrigger
        render={<Button variant="ghost" size="icon" className="relative" />}
        disabled={!hydrated}
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : "Notifications"}
      >
        <Bell />
        {unread > 0 && (
          <span
            aria-hidden
            className="absolute -top-0.5 -right-0.5 min-w-4 rounded-full bg-status-critical px-1 text-[10px] leading-4 font-semibold text-on-status"
          >
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 max-w-[calc(100vw-2rem)] p-0">
        <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
          <PopoverTitle className="text-sm font-medium">Notifications</PopoverTitle>
          {unread > 0 && (
            <Button
              variant="ghost"
              size="sm"
              disabled={busy}
              onClick={() =>
                markRead(() =>
                  api.POST("/teams/{teamId}/notifications/read-all", { params: { path: { teamId } } }),
                )
              }
            >
              Mark all as read
            </Button>
          )}
        </div>
        {!current ? (
          <p className="px-3 py-6 text-center text-sm text-muted-foreground">Loading…</p>
        ) : current.items.length === 0 ? (
          <p className="px-3 py-6 text-center text-sm text-muted-foreground">No notifications.</p>
        ) : (
          <ul className="max-h-96 divide-y overflow-auto">
            {current.items.map((item) => {
              const { label, icon: Icon, tone } = severities[item.severity];
              return (
                <li key={item.id} className={item.read ? "px-3 py-2" : "bg-muted/50 px-3 py-2"}>
                  <div className="flex items-start gap-2">
                    <Icon className={`mt-0.5 size-4 shrink-0 ${tone}`} aria-hidden />
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="text-sm">
                        <span className="sr-only">{label}: </span>
                        {item.message}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {label}, {when(item.createdAt)}
                        {!item.read && ", unread"}
                      </p>
                      <div className="flex gap-3 text-xs">
                        {item.link && (
                          <Link href={item.link} className="underline underline-offset-4">
                            Open
                          </Link>
                        )}
                        {!item.read && (
                          <button
                            type="button"
                            disabled={busy}
                            className="underline underline-offset-4 disabled:opacity-50"
                            onClick={() =>
                              markRead(() =>
                                api.POST("/teams/{teamId}/notifications/{notificationId}/read", {
                                  params: { path: { teamId, notificationId: item.id } },
                                }),
                              )
                            }
                          >
                            Mark read
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
