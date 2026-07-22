"use client";

import { CalendarDays, Layers } from "lucide-react";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate, formatDuration } from "@/lib/format";
import { bookHref } from "@/lib/links";
import { cn } from "@/lib/utils";
import type {
  BookingInsights,
  CalendarDotTone,
  DayAvailabilityForecastPoint,
} from "@/services/booking-insights";
