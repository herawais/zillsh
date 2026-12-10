import { cn } from "@/lib/utils";

/** A share in words: "12 %", "0.4 %" below 10. */
export function formatPercent(percent: number): string {
  const value = Math.max(0, percent);
  return `${value < 10 ? Math.round(value * 10) / 10 : Math.round(value)} %`;
}

/**
 * How much of something is used, as a bar and its share in words: CPU or RAM on
 * an instance card. Without a reading (`percent` null) the bar is empty and the
 * share reads "–". `detail` ("191 MB of 2 GB") shows on hover and is read with
 * the share. `compact` drops the visible label and narrows the bar, for a table
 * cell; the label still names the meter.
 */
export function UsageBar({
  label,
  percent,
  detail,
  compact = false,
}: {
  label: string;
  percent: number | null;
  detail?: string;
  compact?: boolean;
}) {
  const share = percent === null ? null : Math.min(100, Math.max(0, percent));
  const text = share === null ? "–" : formatPercent(percent!);
  const spoken = share === null ? "No reading yet" : detail ? `${text}, ${detail}` : text;

  return (
    <div data-usage-bar className={cn("flex items-center gap-3", compact && "justify-end gap-2")} title={detail}>
      {!compact && <span className="w-12 shrink-0 text-[13px] text-muted-foreground">{label}</span>}
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={share ?? 0}
        aria-valuetext={spoken}
        className={cn("h-1.5 overflow-hidden rounded-full bg-muted", compact ? "w-16" : "min-w-0 flex-1")}
      >
        {share !== null && <div className="h-full rounded-full bg-primary" style={{ width: `${share}%` }} />}
      </div>
      <span
        aria-hidden
        className={cn("shrink-0 text-right text-[13px] tabular-nums", compact ? "w-11" : "w-12", share === null && "text-muted-foreground")}
      >
        {text}
      </span>
    </div>
  );
}
