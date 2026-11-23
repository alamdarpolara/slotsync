"use client";

import { BarChart3, CalendarClock, Clock } from "lucide-react";
import { useSyncExternalStore } from "react";
import {
  Bar,
  CartesianGrid,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { OwnerWeekdaySchedule } from "@/services/availability";

const emptySubscribe = () => () => {};

function useIsHydrated(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
}

function parseMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(":");
  return Number(h) * 60 + Number(m);
}

type DayCapacityPoint = {
  weekday: number;
  shortDay: string;
  label: string;
  open: boolean;
  hoursOpen: number;
  gridIntervals: number;
  rangeText: string;
};

type CapacityTooltipPayload = {
  payload?: DayCapacityPoint;
};

function CapacityTooltip({
  active,
  payload,
}: {
  active?: boolean;
  payload?: CapacityTooltipPayload[];
}) {
  const pt = payload?.[0]?.payload;
  if (!active || !pt) {
    return null;
  }

  return (
    <div className="rounded-xl border border-border bg-popover/95 px-3 py-2 text-xs text-popover-foreground shadow-xl backdrop-blur-md">
      <p className="font-semibold text-foreground">{pt.label}</p>
      <p className="mt-1 font-mono text-muted-foreground">{pt.rangeText}</p>
      {pt.open ? (
        <div className="mt-1.5 flex items-center justify-between gap-4 border-t border-border/60 pt-1.5 font-mono">
          <span className="text-muted-foreground">{pt.hoursOpen}h open</span>
          <span className="font-semibold text-foreground">
            {pt.gridIntervals} grid slots
          </span>
        </div>
      ) : null}
    </div>
  );
}

export function AvailabilityCapacityChart({
  week,
  slotIntervalMinutes,
  exceptionCount,
  timezone,
}: {
  week: readonly OwnerWeekdaySchedule[];
  slotIntervalMinutes: number;
  exceptionCount: number;
  timezone: string;
}) {
  const hydrated = useIsHydrated();

  const series: DayCapacityPoint[] = week.map((day) => {
    if (!day.isOpen || !day.opens || !day.closes) {
      return {
        weekday: day.weekday,
        shortDay: day.dayName.slice(0, 3),
        label: day.dayName,
        open: false,
        hoursOpen: 0,
        gridIntervals: 0,
        rangeText: "Closed",
      };
    }

    const spanMinutes = Math.max(
      0,
      parseMinutes(day.closes) - parseMinutes(day.opens),
    );
    const hoursOpen = Math.round((spanMinutes / 60) * 10) / 10;
    const gridIntervals =
      slotIntervalMinutes > 0
        ? Math.floor(spanMinutes / slotIntervalMinutes)
        : 0;

    return {
      weekday: day.weekday,
      shortDay: day.dayName.slice(0, 3),
      label: day.dayName,
      open: true,
      hoursOpen,
      gridIntervals,
      rangeText: `${day.opens}–${day.closes}`,
    };
  });

  const totalWeeklyHours =
    Math.round(series.reduce((sum, pt) => sum + pt.hoursOpen, 0) * 10) / 10;
  const totalWeeklySlots = series.reduce(
    (sum, pt) => sum + pt.gridIntervals,
    0,
  );
  const openDaysCount = series.filter((pt) => pt.open).length;

  return (
    <section
      aria-label="Weekly capacity overview"
      data-availability-capacity-chart="true"
      className="grid gap-4 xl:grid-cols-12"
    >
      <Card
        size="sm"
        className="border-border bg-card shadow-2xs xl:col-span-8"
      >
        <CardHeader className="border-b border-border pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-sm">
              <BarChart3 aria-hidden="true" className="size-4 text-chart-1" />
              <span>Weekly capacity ({timezone})</span>
            </CardTitle>
            <div className="flex items-center gap-1.5">
              <Badge variant="secondary" className="font-mono text-[11px]">
                {totalWeeklyHours}h / wk
              </Badge>
              <Badge variant="outline" className="font-mono text-[11px]">
                {totalWeeklySlots} grid slots
              </Badge>
            </div>
          </div>
        </CardHeader>

        <CardContent className="pt-4">
          {!hydrated ? (
            <div
              aria-hidden="true"
              className="h-48 w-full animate-pulse rounded-xl bg-muted/30"
            />
          ) : (
            <div className="h-48 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={series}
                  margin={{ top: 6, right: 12, left: -16, bottom: 0 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke="var(--border)"
                  />
                  <XAxis
                    dataKey="shortDay"
                    tickLine={false}
                    axisLine={false}
                    tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                  />
                  <YAxis
                    yAxisId="slots"
                    allowDecimals={false}
                    tickLine={false}
                    axisLine={false}
                    width={32}
                    tick={{ fill: "var(--muted-foreground)", fontSize: 11 }}
                  />
                  <YAxis yAxisId="hours" orientation="right" hide />
                  <Tooltip
                    content={<CapacityTooltip />}
                    cursor={{ fill: "var(--muted)", opacity: 0.25 }}
                  />
                  <Bar
                    yAxisId="slots"
                    dataKey="gridIntervals"
                    fill="var(--chart-1)"
                    radius={[6, 6, 0, 0]}
                    maxBarSize={32}
                    isAnimationActive={true}
                    animationDuration={400}
                  />
                  <Line
                    yAxisId="hours"
                    type="monotone"
                    dataKey="hoursOpen"
                    stroke="var(--chart-2)"
                    strokeWidth={2.25}
                    dot={{ r: 3.5, fill: "var(--chart-2)", strokeWidth: 0 }}
                    isAnimationActive={true}
                    animationDuration={400}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
          )}
        </CardContent>
      </Card>

      <Card
        size="sm"
        className="border-border bg-card shadow-2xs xl:col-span-4"
      >
        <CardHeader className="border-b border-border pb-3">
          <CardTitle className="flex items-center gap-2 text-sm">
            <CalendarClock aria-hidden="true" className="size-4 text-chart-2" />
            <span>Schedule summary</span>
          </CardTitle>
        </CardHeader>

        <CardContent className="grid grid-cols-1 gap-2.5 pt-4 sm:grid-cols-2 xl:grid-cols-1">
          <div className="flex items-center justify-between rounded-xl border border-border bg-background px-3 py-2.5 text-xs">
            <span className="text-muted-foreground">Open weekdays</span>
            <span className="font-mono font-semibold text-foreground">
              {openDaysCount} of 7 days
            </span>
          </div>
          <div className="flex items-center justify-between rounded-xl border border-border bg-background px-3 py-2.5 text-xs">
            <span className="text-muted-foreground">Weekly open span</span>
            <span className="font-mono font-semibold text-foreground">
              {totalWeeklyHours} hours
            </span>
          </div>
          <div className="flex items-center justify-between rounded-xl border border-border bg-background px-3 py-2.5 text-xs">
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <Clock aria-hidden="true" className="size-3.5" />
              Grid step
            </span>
            <span className="font-mono font-semibold text-foreground">
              Every {slotIntervalMinutes} min
            </span>
          </div>
          <div className="flex items-center justify-between rounded-xl border border-border bg-background px-3 py-2.5 text-xs">
            <span className="text-muted-foreground">Date exceptions</span>
            <span className="font-mono font-semibold text-foreground">
              {exceptionCount} scheduled
            </span>
          </div>
        </CardContent>
      </Card>
    </section>
  );
}
