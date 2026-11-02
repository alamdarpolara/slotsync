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

