"use client";

import {
  AlertTriangle,
  CheckCircle2,
  PauseCircle,
  PlayCircle,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { useActionState, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  DEFAULT_MAX_BOOKING_HORIZON_DAYS,
  DEFAULT_MIN_BOOKING_NOTICE_MINUTES,
  INDIA_REGION_CURRENCY,
  WORLDWIDE_DEFAULT_CURRENCY,
  type ClockFormat,
  type PaymentRegion,
} from "@/config/booking";
import { cn } from "@/lib/utils";
import type {
  BookedServiceRegionImpact,
  MaintenanceSweepExecution,
  SavedBusinessSettings,
} from "@/services/settings";
import type { ValidationIssue } from "@/validation";

import {
  ActionOutcomeBanner,
  type OwnerActionOutcome,
  type SuccessFeedback,
} from "./action-feedback";

export type UpdateBusinessSettingsAction = (
  input: unknown,
) => Promise<OwnerActionOutcome<SavedBusinessSettings>>;

export type RunMaintenanceSweepsAction = () => Promise<
  OwnerActionOutcome<MaintenanceSweepExecution>
>;

export type SettingsFormValues = {
  businessName: string;
  businessTagline?: string;
  contactEmail?: string;
  contactPhone?: string;
  studioLocationText?: string;
  bookingBannerText?: string;
  studioClosed?: boolean;
  studioClosureMessage?: string;
  timezone: string;
  paymentRegion: PaymentRegion;
  defaultClockFormat?: ClockFormat;
  slotIntervalMinutes: number;
  holdMinutes: number;
  minBookingNoticeMinutes?: number;
  maxBookingHorizonDays?: number;
  showBookingInsights?: boolean;
  showVisitorTimezoneToggle?: boolean;
  emailRemindersEnabled?: boolean;
  whatsappRemindersEnabled?: boolean;
  cancellationPolicyText?: string;
};

const SELECT_CLASS_NAME =
  "h-9 w-full min-w-0 rounded-lg border border-input bg-background px-3 py-1.5 text-sm text-foreground shadow-2xs transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring";

const TEXTAREA_CLASS_NAME =
  "min-h-20 w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground shadow-2xs transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring";

const CHECKBOX_CLASS_NAME =
  "size-4 shrink-0 rounded border border-input bg-background accent-primary outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring";

const SLOT_INTERVAL_PRESETS = [15, 30, 45, 60] as const;
const HOLD_MINUTES_PRESETS = [10, 15, 20, 30] as const;

function parseNumericField(value: FormDataEntryValue | null): number {
  const raw = typeof value === "string" ? value.trim() : "";
  return raw.length === 0 ? Number.NaN : Number(raw);
}
