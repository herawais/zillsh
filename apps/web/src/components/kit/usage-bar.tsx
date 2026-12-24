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
 * the share. `label` names the meter; the caller shows it, beside the bar or as
 * a column header, which starts where the bar does. `compact` narrows the bar,
 * for a table cell. It fills with the data color, `--chart-1`: a green fill read
 * as "fine" however full it was.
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
  const spoken = share === null ? "No reading" : detail ? `${text}, ${detail}` : text;

  return (
    <div data-usage-bar className={cn("flex items-center gap-3", compact && "gap-2")} title={detail}>
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={share ?? 0}
        aria-valuetext={spoken}
        className={cn("h-1.5 overflow-hidden rounded-full bg-border", compact ? "w-16" : "min-w-0 flex-1")}
      >
        {share !== null && <div className="h-full rounded-full bg-chart-1" style={{ width: `${share}%` }} />}
      </div>
      <span
        aria-hidden
        className={cn("shrink-0 text-right tabular-nums", compact ? "w-11" : "w-12", share === null && "text-muted-foreground")}
      >
        {text}
      </span>
    </div>
  );
}
