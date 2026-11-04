"use client";

import { CalendarClock } from "lucide-react";
import Link from "next/link";
import { useActionState, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { DASHBOARD_PATH } from "@/lib/links";
import type {
  BookingRefundResult,
  CancelledBooking,
  DeletedTerminalBooking,
  RescheduledBooking,
  RetriedBookingRefund,
  RetriedBookingReminder,
  UpdatedBookingNotes,
} from "@/services/bookings";
import type { RefundOutcome } from "@/services/payments/refunds";

import {
  ActionOutcomeBanner,
  type OwnerActionOutcome,
  type SuccessFeedback,
} from "./action-feedback";

export type CancelBookingAction = (
  input: unknown,
) => Promise<OwnerActionOutcome<CancelledBooking>>;

export type RetryBookingRefundAction = (
  input: unknown,
) => Promise<OwnerActionOutcome<RetriedBookingRefund>>;

export type RetryBookingReminderAction = (
  input: unknown,
) => Promise<OwnerActionOutcome<RetriedBookingReminder>>;

export type RescheduleBookingAction = (
  input: unknown,
) => Promise<OwnerActionOutcome<RescheduledBooking>>;

export type SaveBookingNotesAction = (
  input: unknown,
) => Promise<OwnerActionOutcome<UpdatedBookingNotes>>;

export type DeleteTerminalBookingAction = (
  input: unknown,
) => Promise<OwnerActionOutcome<DeletedTerminalBooking>>;

const TEXTAREA_CLASS_NAME =
  "min-h-24 w-full min-w-0 rounded-lg border border-input bg-background px-2.5 py-2 text-sm text-foreground transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring";

export async function runCancelBookingForm(
  onCancel: CancelBookingAction,
  _previous: OwnerActionOutcome<CancelledBooking> | null,
  formData: FormData,
): Promise<OwnerActionOutcome<CancelledBooking>> {
  const bookingId = formData.get("bookingId");

  return onCancel({
    bookingId: typeof bookingId === "string" ? bookingId : "",
  });
}
