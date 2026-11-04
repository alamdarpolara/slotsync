import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import type {
  BookingStatus,
  PaymentProvider,
  PaymentStatus,
} from "@/db/queries/bookings";
import { formatDate, formatDuration } from "@/lib/format";
import { DASHBOARD_PATH, dashboardBookingsIcsHref } from "@/lib/links";
import {
  readOwnerBookingDetail,
  type OwnerBookingDetail,
  type OwnerBookingPaymentDetail,
  type OwnerBookingReminderDetail,
  type OwnerBookingsReadOptions,
} from "@/services/bookings";

import {
  BookingDetailControls,
  BookingNotesForm,
  ReminderRetryControl,
  type CancelBookingAction,
  type DeleteTerminalBookingAction,
  type RescheduleBookingAction,
  type RetryBookingRefundAction,
  type RetryBookingReminderAction,
  type SaveBookingNotesAction,
} from "./booking-detail-controls";
import { CopyButton } from "./copy-button";
import { DashboardShell, guardDashboardPage } from "./shell";

const STATUS_LABEL: Record<BookingStatus, string> = {
  pending: "Pending",
  confirmed: "Confirmed",
  cancelled: "Cancelled",
  expired: "Expired",
};

function formatProviderName(provider: PaymentProvider): string {
  return provider.slice(0, 1).toUpperCase() + provider.slice(1);
}

const PAYMENT_STATUS_LABEL: Record<PaymentStatus, string> = {
  created: "Created",
  captured: "Captured",
  failed: "Failed",
  refunded: "Refunded",
};

function reminderChannelLabel(
  channel: OwnerBookingReminderDetail["channel"],
): string {
  return channel === "whatsapp" ? "WhatsApp" : "Email";
}

function reminderStatusLabel(
  status: OwnerBookingReminderDetail["status"],
): string {
  switch (status) {
    case "sent":
      return "Delivered";
    case "failed":
      return "Failed";
    case "pending":
      return "Scheduled";
  }
}
