import { cn } from "@/lib/utils";

/**
 * Zillsh's mark: the white "Z" on indigo, as the browser icon draws it
 * (src/lib/brand-mark.tsx). 20px in the sidebar's team switcher. Decorative:
 * what sits beside it names it.
 */
export function ZillshMark({ className }: { className?: string }) {
  return (
    <svg aria-hidden viewBox="0 0 26 26" className={cn("size-5 shrink-0", className)}>
      <rect width="26" height="26" rx="7" className="fill-primary" />
      <path
        d="M8.5 8h9l-9 10h9"
        fill="none"
        className="stroke-primary-foreground"
        strokeWidth={2.6}
        strokeLinecap="square"
        strokeLinejoin="miter"
      />
    </svg>
  );
}
