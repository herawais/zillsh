export { cn } from "cn"

/** A date as "Dec 15, 2026". */
export function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString("en", { dateStyle: "medium" })
}
