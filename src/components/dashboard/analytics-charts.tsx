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

