"use client";

import { Check, Copy, LayoutGrid, List, Rows3, Search, X } from "lucide-react";
import Link from "next/link";
import { useState, useSyncExternalStore } from "react";
import { toast } from "sonner";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatDate, formatDuration } from "@/lib/format";
import { dashboardBookingDetailHref } from "@/lib/links";
import type { OwnerBookingListItem } from "@/services/bookings";

const emptySubscribe = () => () => {};

function useIsHydrated(): boolean {
  return useSyncExternalStore(
    emptySubscribe,
    () => true,
    () => false,
  );
}

type ViewDensity = "comfortable" | "compact" | "cards";

function bookingStatusLabel(status: OwnerBookingListItem["status"]): string {
  switch (status) {
    case "confirmed":
      return "Confirmed";
    case "pending":
      return "Pending hold";
    case "cancelled":
      return "Cancelled";
    case "expired":
      return "Expired hold";
  }
}

function bookingStatusDotClass(status: OwnerBookingListItem["status"]): string {
  switch (status) {
    case "confirmed":
      return "bg-chart-2";
    case "pending":
      return "bg-chart-3";
    case "cancelled":
      return "bg-destructive";
    case "expired":
      return "bg-muted-foreground";
  }
}

function paymentStatusLabel(item: OwnerBookingListItem): string {
  if (item.paymentStatus === null) {
    return "No payment";
  }

  switch (item.paymentStatus) {
    case "captured":
      return item.refundRequired
        ? item.providerRefundId !== null
          ? "Captured · Refund pending"
          : "Captured · Refund required"
        : "Captured";
    case "refunded":
      return "Refunded";
    case "created":
      return "Order created";
    case "failed":
      return "Payment failed";
  }
}

export function BookingsListInteractive({
  items,
}: {
  items: readonly OwnerBookingListItem[];
}) {
  const hydrated = useIsHydrated();
  const [query, setQuery] = useState("");
  const [density, setDensity] = useState<ViewDensity>("comfortable");
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const normalizedQuery = query.trim().toLowerCase();
