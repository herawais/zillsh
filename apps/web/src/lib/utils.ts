import { createCn } from "cn/config"

/**
 * clsx and tailwind-merge in one. It knows the type scale's own sizes in
 * globals.css, which would otherwise read as colors: `cn("text-tag",
 * "text-status-good-text")` keeps both.
 */
export const cn = createCn({
  extend: { classGroups: { "font-size": [{ text: ["tag", "emphasis", "title", "stat", "mono"] }] } },
})

/** A date as "Dec 15, 2026". */
export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en", { dateStyle: "medium" })
}

const ago = new Intl.RelativeTimeFormat("en", { numeric: "auto" })

/**
 * How long ago, as "5 minutes ago" or "yesterday". It depends on the clock, so
 * only for what the browser renders alone, never in server-rendered text.
 */
export function timeAgo(iso: string): string {
  const minutes = Math.round((new Date(iso).getTime() - Date.now()) / 60_000)
  if (minutes > -60) return ago.format(minutes, "minute")
  if (minutes > -24 * 60) return ago.format(Math.round(minutes / 60), "hour")
  return ago.format(Math.round(minutes / (24 * 60)), "day")
}
