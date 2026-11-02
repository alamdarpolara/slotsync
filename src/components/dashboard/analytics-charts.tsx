"use client";

import { useSyncExternalStore } from "react";
import {
  Activity,
  BarChart3,
  Flame,
  PieChart as PieChartIcon,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { OwnerAnalyticsSummary } from "@/services/bookings";

const emptySubscribe = () => () => {};

function useIsHydrated(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
}

function heatmapCellClass(count: number, maxCount: number): string {
  if (count <= 0 || maxCount <= 0) {
    return "gh-tile-0 text-muted-foreground";
  }

  const ratio = count / maxCount;
  if (ratio <= 0.25) {
    return "gh-tile-1 text-foreground";
  }
  if (ratio <= 0.5) {
    return "gh-tile-2 text-foreground font-medium";
  }
  if (ratio <= 0.75) {
    return "gh-tile-3 text-foreground font-semibold";
  }
  return "gh-tile-4 text-foreground font-semibold shadow-2xs";
}

type DailyTooltipPayloadItem = {
  payload?: {
    shortLabel: string;
    date: string;
    settledLabel: string;
    confirmedCount: number;
    pendingCount: number;
    cancelledCount: number;
  };
};

function DailyChartTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: DailyTooltipPayloadItem[];
}) {
  const point = payload?.[0]?.payload;
  if (!active || !point) {
    return null;
  }

  return (
    <div className="rounded-xl border border-border bg-popover/95 px-3.5 py-2.5 text-xs text-popover-foreground shadow-xl backdrop-blur-md">
      <p className="font-semibold text-foreground">
        {point.shortLabel}{" "}
        <span className="font-mono font-normal text-muted-foreground">
          ({point.date})
        </span>
      </p>
      <div className="mt-1.5 flex flex-col gap-1">
        <div className="flex items-center justify-between gap-5">
          <span className="text-muted-foreground">Net settled</span>
          <span className="font-mono font-semibold text-foreground">
            {point.settledLabel}
          </span>
        </div>
        <div className="flex items-center justify-between gap-5">
          <span className="text-muted-foreground">Confirmed</span>
          <span className="font-mono font-medium text-foreground">
            {point.confirmedCount}
          </span>
        </div>
        {point.pendingCount > 0 ? (
          <div className="flex items-center justify-between gap-5">
            <span className="text-muted-foreground">Pending holds</span>
            <span className="font-mono text-foreground">
              {point.pendingCount}
            </span>
          </div>
        ) : null}
        {point.cancelledCount > 0 ? (
          <div className="flex items-center justify-between gap-5">
            <span className="text-muted-foreground">Cancelled</span>
            <span className="font-mono text-foreground">
              {point.cancelledCount}
            </span>
          </div>
        ) : null}
      </div>
    </div>
  );
}

type ServiceTooltipPayloadItem = {
  payload?: {
    serviceName: string;
    confirmedCount: number;
    settledLabel: string;
  };
};

function ServiceMixTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: ServiceTooltipPayloadItem[];
}) {
  const item = payload?.[0]?.payload;
  if (!active || !item) {
    return null;
  }

  return (
    <div className="rounded-xl border border-border bg-popover/95 px-3 py-2 text-xs text-popover-foreground shadow-xl backdrop-blur-md">
      <p className="font-semibold text-foreground">{item.serviceName}</p>
      <p className="mt-1 font-mono text-muted-foreground">
        <strong className="text-foreground">{item.confirmedCount}</strong>{" "}
        confirmed · {item.settledLabel}
      </p>
    </div>
  );
}

export function AnalyticsCharts({
  analytics,
  timezone,
}: {
  analytics: OwnerAnalyticsSummary;
  from?: string;
  to?: string;
  timezone: string;
}) {
  const hydrated = useIsHydrated();
  const { dailySeries, statusBreakdown, topServices, peakHeatmap } = analytics;

  const totalSettledMinor = dailySeries.reduce(
    (sum, item) => sum + item.settledMinorUnits,
    0,
  );
  const hasDailyActivity =
    totalSettledMinor > 0 || statusBreakdown.totalWindowCount > 0;

  let busiestSlotSummary: string | null = null;
  let busiestCount = 0;
  for (const band of peakHeatmap.bands) {
    band.countsByWeekday.forEach((count, weekdayIdx) => {
      if (count > busiestCount) {
        busiestCount = count;
        const day = peakHeatmap.weekdayLabels[weekdayIdx] ?? "Day";
        busiestSlotSummary = `${day} ${band.label} (${count})`;
      }
    });
  }

  const funnelSlices = [
    {
      key: "confirmed",
      name: "Confirmed",
      value: statusBreakdown.confirmedCount,
      color: "var(--chart-2)",
      dotClass: "bg-chart-2",
    },
    {
      key: "pending",
      name: "Pending hold",
      value: statusBreakdown.pendingCount,
      color: "var(--chart-3)",
      dotClass: "bg-chart-3",
    },
    {
      key: "cancelled",
      name: "Cancelled",
      value: statusBreakdown.cancelledCount,
      color: "var(--chart-5)",
      dotClass: "bg-chart-5",
    },
    {
      key: "expired",
      name: "Expired hold",
      value: statusBreakdown.expiredCount,
      color: "var(--muted-foreground)",
      dotClass: "bg-muted-foreground",
    },
  ];
  const nonZeroSlices = funnelSlices.filter((slice) => slice.value > 0);

  return (
    <section
      aria-label="Schedule and revenue analytics"
      data-analytics-charts="true"
      className="grid gap-4 xl:grid-cols-12"
    >
      {/* 1. Daily Revenue & Confirmed Volume (7 cols on wide desktop) */}
      <Card
        size="sm"
        className="border-border bg-card shadow-2xs transition-shadow hover:shadow-sm xl:col-span-7"
      >
        <CardHeader className="border-b border-border pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <TrendingUp aria-hidden="true" className="size-4 text-chart-1" />
              <span>Settled revenue &amp; volume</span>
            </CardTitle>
            <div className="flex items-center gap-1.5">
              <Badge variant="muted" className="font-mono text-[10px]">
                {statusBreakdown.confirmedCount} confirmed
              </Badge>
              <Badge variant="outline" className="font-mono text-[10px]">
                {dailySeries.length}d
              </Badge>
            </div>
          </div>
        </CardHeader>

        <CardContent className="pt-4">
          {!hasDailyActivity ? (
            <div className="flex h-56 flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed border-border bg-muted/20 px-4 text-center">
              <Activity
                aria-hidden="true"
                className="size-5 text-muted-foreground"
              />
              <p className="text-xs font-medium text-foreground">
                No booking activity in this window
              </p>
            </div>
          ) : !hydrated ? (
            <div
              aria-hidden="true"
              className="h-56 w-full animate-pulse rounded-xl bg-muted/30"
            />
          ) : (
            <div className="h-56 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={dailySeries}
                  margin={{ top: 8, right: 10, left: -16, bottom: 0 }}
                >
                  <defs>
                    <linearGradient
                      id="ssRevenueFill"
                      x1="0"
                      y1="0"
                      x2="0"
                      y2="1"
                    >
                      <stop
                        offset="5%"
                        stopColor="var(--chart-1)"
                        stopOpacity={0.38}
                      />
                      <stop
                        offset="95%"
                        stopColor="var(--chart-1)"
                        stopOpacity={0.02}
                      />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke="var(--border)"
                  />
                  <XAxis
                    dataKey="shortLabel"
                    tickLine={false}
                    axisLine={false}
                    minTickGap={20}
                    tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                  />
                  <YAxis yAxisId="revenue" hide domain={[0, "auto"]} />
                  <YAxis
                    yAxisId="count"
                    allowDecimals={false}
                    tickLine={false}
                    axisLine={false}
                    width={32}
                    tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                  />
                  <Tooltip
                    content={<DailyChartTooltip />}
                    cursor={{ fill: "var(--muted)", opacity: 0.25 }}
                  />
                  <Area
                    yAxisId="revenue"
                    type="monotone"
                    dataKey="settledMinorUnits"
                    stroke="var(--chart-1)"
                    strokeWidth={2.25}
                    fill="url(#ssRevenueFill)"
                    activeDot={{ r: 4, strokeWidth: 0, fill: "var(--chart-1)" }}
                    isAnimationActive={true}
                    animationDuration={420}
                  />
                  <Bar
                    yAxisId="count"
                    dataKey="confirmedCount"
                    fill="var(--chart-2)"
                    radius={[5, 5, 0, 0]}
                    maxBarSize={22}
                    isAnimationActive={true}
                    animationDuration={420}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 2. Status Funnel & Conversion Rate (5 cols on wide desktop) */}
      <Card
        size="sm"
        className="border-border bg-card shadow-2xs transition-shadow hover:shadow-sm xl:col-span-5"
      >
        <CardHeader className="border-b border-border pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <PieChartIcon
                aria-hidden="true"
                className="size-4 text-chart-2"
              />
              <span>Conversion funnel</span>
            </CardTitle>
            <Badge variant="secondary" className="font-mono text-[11px]">
              {statusBreakdown.conversionRatePct}% converted
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="grid items-center gap-4 pt-4 sm:grid-cols-[10.5rem_1fr]">
          <div className="relative mx-auto flex size-40 items-center justify-center">
            {hydrated && nonZeroSlices.length > 0 ? (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={nonZeroSlices}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={48}
                    outerRadius={70}
                    paddingAngle={nonZeroSlices.length > 1 ? 3 : 0}
                    strokeWidth={0}
                    isAnimationActive={true}
                    animationDuration={420}
                  >
                    {nonZeroSlices.map((slice) => (
                      <Cell key={slice.key} fill={slice.color} />
                    ))}
                  </Pie>
                </PieChart>
              </ResponsiveContainer>
            ) : (
              <div className="size-36 rounded-full border-8 border-muted/50" />
            )}
            <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
              <span className="font-mono text-xl font-semibold tabular-nums text-foreground">
                {statusBreakdown.conversionRatePct}%
              </span>
              <span className="text-[10px] text-muted-foreground">
                Confirmed
              </span>
            </div>
          </div>

          <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-1">
            {funnelSlices.map((slice) => {
              const share =
                statusBreakdown.totalWindowCount > 0
                  ? Math.round(
                      (slice.value / statusBreakdown.totalWindowCount) * 100,
                    )
                  : 0;
              return (
                <div
                  key={slice.key}
                  className="flex items-center justify-between gap-2 rounded-lg border border-border/60 bg-background/50 px-2.5 py-2 text-xs transition-colors hover:bg-muted/40"
                >
                  <dt className="inline-flex items-center gap-2 text-muted-foreground">
                    <span
                      aria-hidden="true"
                      className={`size-2 rounded-full ${slice.dotClass}`}
                    />
                    <span>{slice.name}</span>
                  </dt>
                  <dd className="flex items-center gap-2 font-mono tabular-nums">
                    <span className="text-[10px] text-muted-foreground">
                      {share}%
                    </span>
                    <span className="font-semibold text-foreground">
                      {slice.value}
                    </span>
                  </dd>
                </div>
              );
            })}
          </dl>
        </CardContent>
      </Card>

      {/* 3. Service Performance Mix (6 cols on wide desktop) */}
      <Card
        size="sm"
        className="border-border bg-card shadow-2xs transition-shadow hover:shadow-sm xl:col-span-6"
      >
        <CardHeader className="border-b border-border pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <BarChart3 aria-hidden="true" className="size-4 text-chart-3" />
              <span>Service mix</span>
            </CardTitle>
            {topServices[0] ? (
              <Badge variant="outline" className="font-mono text-[10px]">
                Top: {topServices[0].serviceName}
              </Badge>
            ) : null}
          </div>
        </CardHeader>

        <CardContent className="pt-4">
          {topServices.length === 0 ? (
            <div className="flex h-48 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border bg-muted/20 px-4 text-center">
              <p className="text-xs font-medium text-foreground">
                No service bookings in this window
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-3.5">
              {hydrated ? (
                <div className="h-36 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                      data={topServices}
                      layout="vertical"
                      margin={{ top: 0, right: 14, left: 0, bottom: 0 }}
                    >
                      <XAxis type="number" allowDecimals={false} hide />
                      <YAxis
                        type="category"
                        dataKey="serviceName"
                        width={132}
                        tickLine={false}
                        axisLine={false}
                        tick={{ fill: "var(--foreground)", fontSize: 11 }}
                      />
                      <Tooltip
                        content={<ServiceMixTooltip />}
                        cursor={{ fill: "var(--muted)", opacity: 0.25 }}
                      />
                      <Bar
                        dataKey="confirmedCount"
                        fill="var(--chart-1)"
                        radius={[0, 6, 6, 0]}
                        barSize={16}
                        isAnimationActive={true}
                        animationDuration={400}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              ) : null}

              <ul className="divide-y divide-border/60 rounded-xl border border-border/60 bg-background/40">
                {topServices.slice(0, 4).map((svc) => (
                  <li
                    key={svc.serviceId}
                    className="flex items-center justify-between gap-3 px-3 py-2 text-xs transition-colors hover:bg-muted/30"
                  >
                    <span className="truncate font-medium text-foreground">
                      {svc.serviceName}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground">
                      <strong className="text-foreground">
                        {svc.confirmedCount}
                      </strong>{" "}
                      confirmed · {svc.settledLabel}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </CardContent>
      </Card>

      {/* 4. Peak Day × Hour Utilization Heatmap (6 cols on wide desktop) */}
      <Card
        size="sm"
        className="border-border bg-card shadow-2xs transition-shadow hover:shadow-sm xl:col-span-6"
      >
        <CardHeader className="border-b border-border pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <Flame aria-hidden="true" className="size-4 text-chart-4" />
              <span>Peak booking hours ({timezone})</span>
            </CardTitle>

            {busiestSlotSummary ? (
              <Badge
                variant="outline"
                className="gap-1 font-mono text-[10px] text-foreground"
              >
                <Sparkles aria-hidden="true" className="size-3 text-chart-4" />
                Peak: {busiestSlotSummary}
              </Badge>
            ) : null}
          </div>
        </CardHeader>

        <CardContent className="pt-4">
          <div className="overflow-x-auto pb-1">
            <div
              data-peak-heatmap="true"
              className="flex min-w-[20rem] flex-col gap-1.5"
            >
              <div className="grid grid-cols-[3.5rem_repeat(7,minmax(0,1fr))] items-center gap-1.5 text-center text-[10px] font-medium text-muted-foreground">
                <span className="text-left">Hours</span>
                {peakHeatmap.weekdayLabels.map((day) => (
                  <span key={day}>{day}</span>
                ))}
              </div>

              {peakHeatmap.bands.map((band) => (
                <div
                  key={band.id}
                  className="grid grid-cols-[3.5rem_repeat(7,minmax(0,1fr))] items-center gap-1.5"
                >
                  <span className="font-mono text-[10px] tabular-nums text-muted-foreground">
                    {band.label}
                  </span>
                  {band.countsByWeekday.map((count, weekdayIdx) => {
                    const dayLabel =
                      peakHeatmap.weekdayLabels[weekdayIdx] ?? "Day";
                    const summary = `${dayLabel} ${band.label}: ${count} ${count === 1 ? "booking" : "bookings"}`;
                    return (
                      <div
                        key={`${band.id}-${dayLabel}`}
                        title={summary}
                        className={`flex h-7 items-center justify-center rounded-md border font-mono text-[10px] tabular-nums transition-all ${heatmapCellClass(
                          count,
                          peakHeatmap.maxCellCount,
                        )}`}
                      >
                        {count > 0 ? count : "·"}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}
