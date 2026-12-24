"use client";

import { useCallback, useEffect, useId, useState } from "react";
import { Area, AreaChart, CartesianGrid, XAxis, YAxis } from "recharts";
import { Panel } from "@/components/kit/panel";
import { Button } from "@/components/ui/button";
import { ChartContainer, ChartTooltip, ChartTooltipContent } from "@/components/ui/chart";
import { Skeleton } from "@/components/ui/skeleton";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";
import { NO_METRICS } from "@/lib/cluster";
import { formatCores } from "@/lib/format";

type Point = components["schemas"]["PointDto"];
type Range = "1h" | "24h" | "7d";

const ranges: { value: Range; label: string }[] = [
  { value: "1h", label: "1 hour" },
  { value: "24h", label: "24 hours" },
  { value: "7d", label: "7 days" },
];

/** One chart: a single series over time, so no legend; its title names it. */
type Chart = {
  title: string;
  value: (point: Point) => number | null;
  /** The value as the axis shows it. */
  axis: (value: number) => string;
  /** The value in full, for the tooltip, the table and the latest reading. */
  full: (point: Point) => string;
  domain?: [number, number];
};

const gigabytes = (bytes: number) => `${(bytes / 1024 ** 3).toFixed(1)} GB`;
const megabytes = (bytes: number) => `${Math.round(bytes / 1024 ** 2)} MB`;
const share = (used: number | null | undefined, total: number | null | undefined) =>
  used != null && total ? (used / total) * 100 : null;
const percent = (value: number) => `${Math.round(value)}%`;

const serverCharts: Chart[] = [
  {
    title: "Load",
    value: (p) => p.load1 ?? null,
    axis: (v) => v.toFixed(1),
    full: (p) => (p.load1 == null ? "–" : `${p.load1.toFixed(2)} (1 minute average)`),
  },
  {
    title: "Memory",
    value: (p) => share(p.memoryUsed, p.memoryTotal),
    axis: percent,
    full: (p) =>
      p.memoryUsed == null || !p.memoryTotal
        ? "–"
        : `${percent(share(p.memoryUsed, p.memoryTotal)!)}, ${gigabytes(p.memoryUsed)} of ${gigabytes(p.memoryTotal)}`,
    domain: [0, 100],
  },
  {
    title: "Disk",
    value: (p) => share(p.diskUsed, p.diskTotal),
    axis: percent,
    full: (p) =>
      p.diskUsed == null || !p.diskTotal
        ? "–"
        : `${percent(share(p.diskUsed, p.diskTotal)!)}, ${gigabytes(p.diskUsed)} of ${gigabytes(p.diskTotal)}`,
    domain: [0, 100],
  },
];

const instanceCharts: Chart[] = [
  {
    title: "Memory",
    value: (p) => p.memoryUsed ?? null,
    axis: megabytes,
    full: (p) => (p.memoryUsed == null ? "–" : megabytes(p.memoryUsed)),
  },
  {
    title: "CPU",
    value: (p) => p.cpu ?? null,
    axis: formatCores,
    full: (p) => (p.cpu == null ? "–" : `${formatCores(p.cpu)} cores`),
  },
];

export function ServerMetrics({ teamId, serverId }: { teamId: string; serverId: string }) {
  const load = useCallback(
    (range: Range) =>
      api.GET("/teams/{teamId}/servers/{serverId}/metrics", {
        params: { path: { teamId, serverId }, query: { range } },
      }),
    [teamId, serverId],
  );
  return <Metrics charts={serverCharts} load={load} />;
}

/** `available` is the instance's `metricsAvailable`: without it nothing new is read, and what is missing is said. */
export function InstanceMetrics({
  teamId,
  instanceId,
  available = true,
}: {
  teamId: string;
  instanceId: string;
  available?: boolean;
}) {
  const load = useCallback(
    (range: Range) =>
      api.GET("/teams/{teamId}/instances/{instanceId}/metrics", {
        params: { path: { teamId, instanceId }, query: { range } },
      }),
    [teamId, instanceId],
  );
  return <Metrics charts={instanceCharts} load={load} available={available} />;
}

/**
 * The instance's CPU over the last hour as one small line, for its Overview,
 * with the latest reading beside its title. The Metrics tab has the full charts
 * and the table of values. Asks again every minute, as readings arrive.
 */
export function InstanceCpu({ teamId, instanceId }: { teamId: string; instanceId: string }) {
  const [points, setPoints] = useState<Point[]>();
  const titleId = useId();

  useEffect(() => {
    let stopped = false;
    async function fetchPoints() {
      const { data } = await api
        .GET("/teams/{teamId}/instances/{instanceId}/metrics", {
          params: { path: { teamId, instanceId }, query: { range: "1h" } },
        })
        .catch(() => ({ data: undefined }));
      if (!stopped && data) setPoints(data.filter((point) => point.cpu != null));
    }
    fetchPoints();
    const timer = setInterval(fetchPoints, 60_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [teamId, instanceId]);

  const cores = (value: number) => `${formatCores(value)} cores`;
  const latest = points?.at(-1)?.cpu;
  const highest = points?.length ? Math.max(...points.map((point) => point.cpu!)) : undefined;

  return (
    <figure aria-labelledby={titleId} className="flex flex-col gap-1.5">
      <figcaption className="flex justify-between gap-2">
        <span id={titleId} className="font-medium">
          CPU, last hour
        </span>
        {latest != null && <span className="text-muted-foreground">{cores(latest)} now</span>}
      </figcaption>
      {!points ? (
        <Skeleton className="h-12" />
      ) : points.length === 0 ? (
        <p className="text-xs text-muted-foreground">
          No readings in the last hour yet. Zillsh reads them every minute.
        </p>
      ) : (
        <>
          <p className="sr-only">
            Now {cores(latest!)}, at most {cores(highest!)} in the last hour.
          </p>
          <ChartContainer
            config={{ value: { label: "CPU", color: "var(--chart-1)" } }}
            className="aspect-auto h-12 w-full"
          >
            <AreaChart
              data={points.map((point) => ({ t: point.t, value: point.cpu }))}
              margin={{ top: 2, right: 0, bottom: 2, left: 0 }}
            >
              <YAxis hide domain={[0, "auto"]} />
              <ChartTooltip
                content={
                  <ChartTooltipContent
                    indicator="line"
                    labelFormatter={(_, payload) => {
                      const t = payload?.[0]?.payload?.t;
                      return typeof t === "string" ? fullTime(t) : null;
                    }}
                    formatter={(value) => (
                      <span className="font-medium text-foreground">{cores(Number(value))}</span>
                    )}
                  />
                }
              />
              <Area
                dataKey="value"
                type="monotone"
                stroke="var(--color-value)"
                strokeWidth={2}
                fill="var(--color-value)"
                fillOpacity={0.1}
                dot={points.length < 3 ? { r: 3, fill: "var(--color-value)", fillOpacity: 1 } : false}
                isAnimationActive={false}
              />
            </AreaChart>
          </ChartContainer>
        </>
      )}
    </figure>
  );
}

/**
 * Charts of one range, with the range switch above them and a table of the same
 * values. Readings arrive every minute, so it asks again every minute; while a
 * new range loads, the previous charts stay, dimmed.
 */
function Metrics({
  charts,
  load,
  available = true,
}: {
  charts: Chart[];
  load: (range: Range) => Promise<{ data?: Point[] }>;
  available?: boolean;
}) {
  const [range, setRange] = useState<Range>("1h");
  const [loaded, setLoaded] = useState<{ range: Range; points: Point[] }>();
  const [asTable, setAsTable] = useState(false);

  useEffect(() => {
    let stopped = false;
    async function fetchPoints() {
      const { data } = await load(range).catch(() => ({ data: undefined }));
      if (!stopped && data) setLoaded({ range, points: data });
    }
    fetchPoints();
    const timer = setInterval(fetchPoints, 60_000);
    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [range, load]);

  const points = loaded?.points.filter((p) => charts.some((chart) => chart.value(p) != null));

  return (
    <Panel
      title="Metrics"
      action={
        <>
          <ToggleGroup
            aria-label="Time range"
            variant="outline"
            size="sm"
            spacing={0}
            value={[range]}
            onValueChange={(value) => value[0] && setRange(value[0] as Range)}
          >
            {ranges.map(({ value, label }) => (
              <ToggleGroupItem key={value} value={value}>
                {label}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
          <Button variant="ghost" size="sm" className="-mr-2.5" onClick={() => setAsTable(!asTable)}>
            {asTable ? "Show charts" : "Show as a table"}
          </Button>
        </>
      }
    >
      {!available && (
        <p>
          CPU and memory are unavailable: {NO_METRICS}. Zillsh asks every minute. The sizes, on the
          Database tab, don&apos;t need it.
        </p>
      )}
      {!points ? (
        <Skeleton className="h-48" />
      ) : points.length === 0 ? (
        available && (
          <p className="text-muted-foreground">No readings in this range yet. Zillsh reads them every minute.</p>
        )
      ) : (
        <div className={loaded?.range === range ? undefined : "opacity-50"}>
          {asTable ? (
            <ValuesTable charts={charts} points={points} range={range} />
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              {charts.map((chart) => (
                <MetricChart key={chart.title} chart={chart} points={points} range={range} now={available} />
              ))}
            </div>
          )}
        </div>
      )}
    </Panel>
  );
}

function time(iso: string, range: Range) {
  const date = new Date(iso);
  return range === "7d"
    ? date.toLocaleDateString("en", { month: "short", day: "numeric" })
    : date.toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit", hour12: false });
}

const fullTime = (iso: string) =>
  new Date(iso).toLocaleString("en", { dateStyle: "medium", timeStyle: "short" });

/** `now`: whether readings still come, so the latest is the value now. */
function MetricChart({ chart, points, range, now }: { chart: Chart; points: Point[]; range: Range; now: boolean }) {
  const titleId = useId();
  const rows = points.map((point) => ({ t: point.t, value: chart.value(point), point }));
  const latest = [...points].reverse().find((point) => chart.value(point) != null);

  return (
    <figure aria-labelledby={titleId} className="flex flex-col gap-2">
      <figcaption className="flex items-baseline justify-between gap-2">
        <h3 id={titleId} className="font-medium">
          {chart.title}
        </h3>
        {latest && <span className="text-xs text-muted-foreground">{now ? "Now" : "Last"} {chart.full(latest)}</span>}
      </figcaption>
      <ChartContainer
        config={{ value: { label: chart.title, color: "var(--chart-1)" } }}
        className="aspect-auto h-40 w-full"
      >
        <AreaChart data={rows} margin={{ top: 4, right: 8, bottom: 0, left: 0 }}>
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="t"
            tickFormatter={(t: string) => time(t, range)}
            tickLine={false}
            axisLine={false}
            minTickGap={32}
          />
          <YAxis
            width={64}
            domain={chart.domain ?? [0, "auto"]}
            tickFormatter={chart.axis}
            tickLine={false}
            axisLine={false}
          />
          <ChartTooltip
            content={
              <ChartTooltipContent
                indicator="line"
                labelFormatter={(_, payload) => {
                  const t = payload?.[0]?.payload?.t;
                  return typeof t === "string" ? fullTime(t) : null;
                }}
                formatter={(_, __, item) => (
                  <span className="font-medium text-foreground">{chart.full(item.payload.point)}</span>
                )}
              />
            }
          />
          <Area
            dataKey="value"
            type="monotone"
            stroke="var(--color-value)"
            strokeWidth={2}
            fill="var(--color-value)"
            fillOpacity={0.1}
            // One or two readings draw no line yet: show them as dots, ringed in the surface color.
            dot={
              rows.length < 3
                ? { r: 4, strokeWidth: 2, stroke: "var(--card)", fill: "var(--color-value)", fillOpacity: 1 }
                : false
            }
            isAnimationActive={false}
          />
        </AreaChart>
      </ChartContainer>
    </figure>
  );
}

/** The same values as the charts, newest first, for reading without them. */
function ValuesTable({ charts, points, range }: { charts: Chart[]; points: Point[]; range: Range }) {
  return (
    <div className="max-h-96 overflow-auto rounded-lg border">
      <table className="w-full tabular-nums">
        <caption className="sr-only">Readings of the last {ranges.find((r) => r.value === range)?.label}</caption>
        <thead className="sticky top-0 bg-rail text-xs text-muted-foreground">
          <tr className="border-b text-left">
            <th scope="col" className="h-10 px-4 font-medium">
              Time
            </th>
            {charts.map((chart) => (
              <th key={chart.title} scope="col" className="h-10 px-4 font-medium">
                {chart.title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {[...points].reverse().map((point) => (
            <tr key={point.t} className="border-b last:border-0">
              <th scope="row" className="px-4 py-2 text-left font-normal text-muted-foreground">
                {fullTime(point.t)}
              </th>
              {charts.map((chart) => (
                <td key={chart.title} className="px-4 py-2">
                  {chart.full(point)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
