"use client";

import { useId, useState, type ReactNode } from "react";
import { Bar, BarChart, CartesianGrid, Line, LineChart, XAxis, YAxis, type BarShapeProps } from "recharts";
import type { DotItemDotProps } from "recharts/types/util/types";
import { Panel } from "@/components/kit/panel";
import { Button } from "@/components/ui/button";
import { ChartContainer, ChartTooltip, ChartTooltipContent, type ChartConfig } from "@/components/ui/chart";
import { Skeleton } from "@/components/ui/skeleton";
import type { components } from "@/lib/api/schema";
import { cn } from "@/lib/utils";

type Series = components["schemas"]["ServerSeriesDto"];
type Day = components["schemas"]["UpdatesDayDto"];

/** The categorical hues, in their fixed order (globals.css): one per server, never cycled. */
export const SERIES_COLORS = Array.from({ length: 8 }, (_, n) => `var(--chart-${n + 1})`);

const time = (iso: string) => new Date(iso).toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit", hour12: false });
const fullTime = (iso: string) => new Date(iso).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });
// Days are UTC dates: shown as such, whatever the browser's zone.
const day = (date: string) =>
  new Date(`${date}T00:00:00Z`).toLocaleDateString("en", { month: "short", day: "numeric", timeZone: "UTC" });
const percent = (value: number | null | undefined) => (value == null ? "–" : `${value.toFixed(1)} %`);

/** A legend entry and a tooltip row both start with the series' color, then say its name. */
function Swatch({ color, line = false }: { color: string; line?: boolean }) {
  return (
    <span
      aria-hidden
      className={cn("inline-block shrink-0", line ? "h-0.5 w-3 rounded-full" : "size-2.5 rounded-[2px]")}
      style={{ background: color }}
    />
  );
}

function Legend({ items, line = false }: { items: { name: string; color: string }[]; line?: boolean }) {
  return (
    <ul aria-label="Legend" className="flex flex-wrap gap-x-4 gap-y-1 text-[13px] text-muted-foreground">
      {items.map((item) => (
        <li key={item.name} className="flex items-center gap-1.5">
          <Swatch color={item.color} line={line} />
          {item.name}
        </li>
      ))}
    </ul>
  );
}

function TooltipRow({ color, name, value }: { color: string; name: string; value: string }) {
  return (
    <div className="flex w-full items-center gap-2">
      <Swatch color={color} />
      <span className="text-muted-foreground">{name}</span>
      <span className="ml-auto pl-3 font-medium text-foreground tabular-nums">{value}</span>
    </div>
  );
}

function TableToggle({ asTable, onChange }: { asTable: boolean; onChange(next: boolean): void }) {
  return (
    <Button variant="ghost" size="sm" onClick={() => onChange(!asTable)}>
      {asTable ? "Show charts" : "Show as a table"}
    </Button>
  );
}

/** Loading, inside the panel: the chart's shape. */
function ChartSkeleton({ height }: { height: string }) {
  return <Skeleton className={cn("w-full", height)} />;
}

function Empty({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-[200px] flex-1 items-center justify-center text-center text-[13px] text-muted-foreground">
      {children}
    </div>
  );
}

/** Servers the charts draw: the first 8 by when they were added; the table has them all. */
export const CHARTED = 8;

/**
 * "Servers, last 24 hours": each server's CPU % and memory % in 15-minute
 * buckets, as two charts on one time axis, a line per server in its own color,
 * with one legend for both. `series` is undefined while it loads.
 */
export function ServersPanel({ series }: { series?: Series[] }) {
  const [asTable, setAsTable] = useState(false);
  const charted = (series ?? []).slice(0, CHARTED);
  const config: ChartConfig = Object.fromEntries(
    charted.map((server, n) => [`s${n}`, { label: server.name, color: SERIES_COLORS[n] }]),
  );
  const rows = (metric: "cpu" | "memory") =>
    (charted[0]?.points ?? []).map((point, index) => ({
      t: point.t,
      ...Object.fromEntries(charted.map((server, n) => [`s${n}`, server.points[index]?.[metric] ?? null])),
    }));

  return (
    <Panel
      title="Servers, last 24 hours"
      busy={!series}
      action={series && series.length > 0 && <TableToggle asTable={asTable} onChange={setAsTable} />}
    >
      {!series ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-4 w-40" />
          <ChartSkeleton height="h-[288px]" />
        </div>
      ) : series.length === 0 ? (
        <Empty>No server readings in the last 24 hours yet. Zillsh reads each ready server every minute.</Empty>
      ) : asTable ? (
        <ServersTable series={series} />
      ) : (
        <div className="flex flex-col gap-3">
          <Legend line items={charted.map((server, n) => ({ name: server.name, color: SERIES_COLORS[n] }))} />
          {series.length > CHARTED && (
            <p className="text-[13px] text-muted-foreground">
              The charts show the first {CHARTED} of {series.length} servers; the table lists them all.
            </p>
          )}
          <ServerChart title="CPU" rows={rows("cpu")} config={config} />
          <ServerChart title="Memory" rows={rows("memory")} config={config} axis />
        </div>
      )}
    </Panel>
  );
}

type Row = { t: string } & Record<string, string | number | null>;

/** A reading with no reading on either side draws no line: show it as a dot. */
function lonely(rows: Row[], key: string, color: string) {
  function LonelyDot({ index, cx, cy }: DotItemDotProps) {
    const value = (n: number) => rows[n]?.[key] ?? null;
    if (value(index) === null || value(index - 1) !== null || value(index + 1) !== null || cx == null || cy == null)
      return <g key={index} />;
    return <circle key={index} cx={cx} cy={cy} r={3} fill={color} stroke="var(--card)" strokeWidth={2} />;
  }
  return LonelyDot;
}

function ServerChart({ title, rows, config, axis = false }: { title: string; rows: Row[]; config: ChartConfig; axis?: boolean }) {
  const titleId = useId();
  const keys = Object.keys(config);
  return (
    <figure aria-labelledby={titleId} className="flex flex-col gap-1">
      <figcaption id={titleId} className="text-[13px] font-medium">
        {title}
      </figcaption>
      <ChartContainer config={config} className={cn("aspect-auto w-full", axis ? "h-[124px]" : "h-[100px]")}>
        <LineChart data={rows} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="t"
            hide={!axis}
            tickFormatter={time}
            tickLine={false}
            axisLine={false}
            minTickGap={48}
          />
          <YAxis
            width={44}
            domain={[0, 100]}
            ticks={[0, 50, 100]}
            tickFormatter={(value: number) => `${value} %`}
            tickLine={false}
            axisLine={false}
          />
          <ChartTooltip
            content={
              <ChartTooltipContent
                labelFormatter={(_, payload) => {
                  const t = payload?.[0]?.payload?.t;
                  return typeof t === "string" ? fullTime(t) : null;
                }}
                formatter={(value, name) => (
                  <TooltipRow
                    color={config[String(name)]?.color ?? "currentColor"}
                    name={String(config[String(name)]?.label ?? name)}
                    value={`${title} ${percent(Number(value))}`}
                  />
                )}
              />
            }
          />
          {keys.map((key) => (
            <Line
              key={key}
              dataKey={key}
              type="monotone"
              stroke={`var(--color-${key})`}
              strokeWidth={2}
              dot={lonely(rows, key, `var(--color-${key})`)}
              activeDot={{ r: 4, strokeWidth: 2, stroke: "var(--card)" }}
              connectNulls={false}
              isAnimationActive={false}
            />
          ))}
        </LineChart>
      </ChartContainer>
    </figure>
  );
}

/** The same readings as the charts, newest first, every server included. */
function ServersTable({ series }: { series: Series[] }) {
  const times = series[0].points.map((point) => point.t);
  return (
    <div className="max-h-[300px] overflow-auto rounded-lg border">
      <table className="w-full text-[13px] tabular-nums">
        <caption className="sr-only">CPU and memory of each server, every 15 minutes over the last 24 hours</caption>
        <thead className="sticky top-0 bg-card">
          <tr className="border-b text-left">
            <th scope="col" className="px-3 py-2 font-medium">
              Time
            </th>
            {series.map((server) => (
              <th key={server.id} scope="col" className="px-3 py-2 font-medium whitespace-nowrap">
                {server.name}: CPU, memory
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {times
            .map((t, index) => ({ t, index }))
            .reverse()
            .map(({ t, index }) => (
              <tr key={t} className="border-b last:border-0">
                <th scope="row" className="px-3 py-1.5 text-left font-normal whitespace-nowrap text-muted-foreground">
                  {fullTime(t)}
                </th>
                {series.map((server) => (
                  <td key={server.id} className="px-3 py-1.5 whitespace-nowrap">
                    {percent(server.points[index]?.cpu)}, {percent(server.points[index]?.memory)}
                  </td>
                ))}
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}

const updatesConfig = {
  succeeded: { label: "Succeeded", color: "var(--chart-1)" },
  failed: { label: "Failed", color: "var(--status-critical)" },
} satisfies ChartConfig;

/**
 * A stacked segment: the top one of its bar gets the rounded data end, and the
 * failed segment leaves a 2px gap of the card's surface above the succeeded one.
 */
function Segment({ x, y, width, height, payload, failed }: BarShapeProps & { failed: boolean }) {
  const day = payload as Day;
  const gap = failed && day.succeeded > 0 ? 2 : 0;
  const h = height - gap;
  if (!(h > 0) || !(width > 0)) return <g />;
  const top = failed || day.failed === 0;
  const r = top ? Math.min(4, h, width / 2) : 0;
  const color = failed ? "var(--color-failed)" : "var(--color-succeeded)";
  const d = `M${x},${y + h} L${x},${y + r} Q${x},${y} ${x + r},${y} L${x + width - r},${y} Q${x + width},${y} ${x + width},${y + r} L${x + width},${y + h} Z`;
  return <path d={d} fill={color} />;
}

/**
 * "Updates, last 14 days": a bar a day, its updates that succeeded below those
 * that failed. `days` is undefined while it loads.
 */
export function UpdatesPanel({ days }: { days?: Day[] }) {
  const [asTable, setAsTable] = useState(false);
  const titleId = useId();
  const total = days?.reduce((sum, d) => sum + d.succeeded + d.failed, 0) ?? 0;

  return (
    <Panel
      title="Updates, last 14 days"
      busy={!days}
      action={days && total > 0 && <TableToggle asTable={asTable} onChange={setAsTable} />}
    >
      {!days ? (
        <div className="flex flex-col gap-3">
          <Skeleton className="h-4 w-40" />
          <ChartSkeleton height="h-[288px]" />
        </div>
      ) : total === 0 ? (
        <Empty>No updates ended in the last 14 days.</Empty>
      ) : asTable ? (
        <UpdatesTable days={days} />
      ) : (
        <div className="flex flex-col gap-3">
          <Legend
            items={Object.values(updatesConfig).map((series) => ({ name: series.label, color: series.color }))}
          />
          <figure aria-labelledby={titleId} className="flex flex-col gap-1">
            <figcaption id={titleId} className="sr-only">
              Updates a day: {total} in the last 14 days, {days.reduce((sum, d) => sum + d.failed, 0)} failed
            </figcaption>
            <ChartContainer config={updatesConfig} className="aspect-auto h-[280px] w-full">
              <BarChart data={days} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="day" tickFormatter={day} tickLine={false} axisLine={false} minTickGap={24} />
                <YAxis width={44} allowDecimals={false} tickLine={false} axisLine={false} />
                <ChartTooltip
                  cursor={{ fill: "var(--muted)", opacity: 0.6 }}
                  content={
                    <ChartTooltipContent
                      labelFormatter={(_, payload) => {
                        const date = payload?.[0]?.payload?.day;
                        return typeof date === "string" ? day(date) : null;
                      }}
                      formatter={(value, name) => {
                        const series = updatesConfig[name as keyof typeof updatesConfig];
                        return <TooltipRow color={series.color} name={series.label} value={String(value)} />;
                      }}
                    />
                  }
                />
                <Bar dataKey="succeeded" stackId="day" maxBarSize={24} isAnimationActive={false} shape={(props: BarShapeProps) => <Segment {...props} failed={false} />} />
                <Bar
                  dataKey="failed"
                  stackId="day"
                  maxBarSize={24}
                  isAnimationActive={false}
                  shape={(props: BarShapeProps) => <Segment {...props} failed />}
                />
              </BarChart>
            </ChartContainer>
          </figure>
        </div>
      )}
    </Panel>
  );
}

function UpdatesTable({ days }: { days: Day[] }) {
  return (
    <div className="max-h-[300px] overflow-auto rounded-lg border">
      <table className="w-full text-[13px] tabular-nums">
        <caption className="sr-only">Updates a day over the last 14 days</caption>
        <thead className="sticky top-0 bg-card">
          <tr className="border-b text-left">
            <th scope="col" className="px-3 py-2 font-medium">
              Day
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Succeeded
            </th>
            <th scope="col" className="px-3 py-2 font-medium">
              Failed
            </th>
          </tr>
        </thead>
        <tbody>
          {[...days].reverse().map((d) => (
            <tr key={d.day} className="border-b last:border-0">
              <th scope="row" className="px-3 py-1.5 text-left font-normal text-muted-foreground">
                {day(d.day)}
              </th>
              <td className="px-3 py-1.5">{d.succeeded}</td>
              <td className="px-3 py-1.5">{d.failed}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
