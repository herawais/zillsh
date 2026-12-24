// Text for times, durations and sizes. Server components format with these and
// pass the text to client components, so the server's HTML and the browser's
// first render say the same thing.

/** How long ago `iso` was, from `now`: "just now", "12 min ago", "3 h ago", "2 d ago". */
export function timeAgo(iso: string, now: number): string {
  const seconds = Math.max(0, (now - new Date(iso).getTime()) / 1000);
  if (seconds < 60) return "just now";
  if (seconds < 3600) return `${Math.floor(seconds / 60)} min ago`;
  if (seconds < 86_400) return `${Math.floor(seconds / 3600)} h ago`;
  return `${Math.floor(seconds / 86_400)} d ago`;
}

/** The time between two instants: "45s", "4m 12s", "1h 03m". */
export function duration(fromIso: string, toIso: string): string {
  const total = Math.max(0, Math.round((new Date(toIso).getTime() - new Date(fromIso).getTime()) / 1000));
  const two = (n: number) => String(n).padStart(2, "0");
  if (total < 60) return `${total}s`;
  if (total < 3600) return `${Math.floor(total / 60)}m ${two(total % 60)}s`;
  return `${Math.floor(total / 3600)}h ${two(Math.floor((total % 3600) / 60))}m`;
}

/** A size in bytes, in binary units: "612 MB", "2 GB", "1.5 GB". */
export function formatBytes(bytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit++;
  }
  const rounded = unit >= 3 ? Math.round(value * 10) / 10 : Math.round(value);
  return `${rounded} ${units[unit]}`;
}

/** A day, in UTC: "Mar 12, 2027". For dates a few hours never change, such as a certificate's expiry. */
export function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString("en", { dateStyle: "medium", timeZone: "UTC" });
}

/** A moment in UTC, said so: "Dec 8, 2026, 2:14 PM UTC". The server's own zone would vary. */
export function formatMoment(iso: string): string {
  return `${new Date(iso).toLocaleString("en", { dateStyle: "medium", timeStyle: "short", timeZone: "UTC" })} UTC`;
}

/** CPU in cores: "0.30", and more digits for the little an idle Odoo takes: "0.012", "0.0025". */
export function formatCores(cores: number): string {
  if (cores === 0) return "0";
  return cores.toFixed(cores < 0.01 ? 4 : cores < 0.1 ? 3 : 2);
}
