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
  const filteredItems =
    hydrated && normalizedQuery.length > 0
      ? items.filter((item) => {
          const customer = (item.customerName ?? "").toLowerCase();
          const service = item.serviceName.toLowerCase();
          const date = item.localDate.toLowerCase();
          const id = item.id.toLowerCase();
          return (
            customer.includes(normalizedQuery) ||
            service.includes(normalizedQuery) ||
            date.includes(normalizedQuery) ||
            id.includes(normalizedQuery)
          );
        })
      : items;

  async function copyReference(id: string) {
    try {
      await navigator.clipboard.writeText(id);
      setCopiedId(id);
      toast.success("Booking reference copied.");
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      toast.error("Could not copy booking reference.");
    }
  }

  return (
    <div className="flex flex-col gap-3">
      {hydrated ? (
        <div
          data-bookings-quick-controls="true"
          className="flex flex-col gap-2.5 rounded-xl border border-border bg-card px-3 py-2.5 shadow-2xs sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
        >
          <div className="relative flex min-w-0 w-full flex-1 items-center sm:max-w-sm">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-2.5 size-3.5 text-muted-foreground"
            />
            <Input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Instant filter by customer, service, date, or ID…"
              aria-label="Instant filter loaded bookings"
              className="h-8 pl-8 pr-7 text-xs"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear instant filter"
                className="absolute right-2 rounded p-0.5 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
              >
                <X aria-hidden="true" className="size-3.5" />
              </button>
            ) : null}
          </div>

          <div className="flex items-center gap-1.5">
            {normalizedQuery ? (
              <span className="font-mono text-[11px] text-muted-foreground">
                {filteredItems.length} of {items.length} shown
              </span>
            ) : null}

            <fieldset className="m-0 inline-flex items-center rounded-lg border border-border bg-background p-0.5">
              <legend className="sr-only">Schedule display density</legend>
              <Button
                type="button"
                size="xs"
                variant={density === "comfortable" ? "secondary" : "ghost"}
                onClick={() => setDensity("comfortable")}
                aria-pressed={density === "comfortable"}
                aria-label="Comfortable rows"
              >
                <List aria-hidden="true" className="size-3.5" />
                <span className="hidden md:inline">Comfortable</span>
              </Button>
              <Button
                type="button"
                size="xs"
                variant={density === "compact" ? "secondary" : "ghost"}
                onClick={() => setDensity("compact")}
                aria-pressed={density === "compact"}
                aria-label="Compact rows"
              >
                <Rows3 aria-hidden="true" className="size-3.5" />
                <span className="hidden md:inline">Compact</span>
              </Button>
              <Button
                type="button"
                size="xs"
                variant={density === "cards" ? "secondary" : "ghost"}
                onClick={() => setDensity("cards")}
                aria-pressed={density === "cards"}
                aria-label="Card grid"
              >
                <LayoutGrid aria-hidden="true" className="size-3.5" />
                <span className="hidden md:inline">Cards</span>
              </Button>
            </fieldset>
          </div>
        </div>
      ) : null}

      {filteredItems.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border bg-card/50 px-4 py-8 text-center">
          <p className="text-sm font-medium text-foreground">
            No loaded rows match &ldquo;{query}&rdquo;
          </p>
          <p className="mt-1 text-xs text-muted-foreground">
            Clear the instant search box above to see all {items.length} rows on
            this page.
          </p>
        </div>
      ) : density === "cards" && hydrated ? (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {filteredItems.map((item) => (
            <li key={item.id}>
              <div
                data-booking-row={item.id}
                className="flex h-full flex-col justify-between gap-3 rounded-xl border border-border bg-card p-4 transition-all hover:border-primary/40 hover:shadow-sm"
              >
                <div className="flex flex-col gap-2">
                  <div className="flex items-start justify-between gap-2">
                    <Badge variant="secondary" className="gap-1.5">
                      <span
                        aria-hidden="true"
                        className={`size-1.5 rounded-full ${bookingStatusDotClass(item.status)}`}
                      />
                      {bookingStatusLabel(item.status)}
                    </Badge>
                    <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
                      {item.amountLabel}
                    </span>
                  </div>

                  <div>
                    <p className="font-medium text-card-foreground">
                      {item.serviceName}
                    </p>
                    <p className="mt-0.5 font-mono text-xs tabular-nums text-muted-foreground">
                      {formatDate(item.localDate)} · {item.localStartTime}–
                      {item.localEndTime} {item.zoneLabel}
                    </p>
                  </div>

                  <p className="text-xs text-muted-foreground">
                    Customer:{" "}
                    <span className="font-medium text-card-foreground">
                      {item.customerName ?? "Hold not yet submitted"}
                    </span>{" "}
                    · {paymentStatusLabel(item)}
                  </p>

                  {item.refundRequired ? (
                    <span
                      data-refund-required="true"
                      className="w-fit rounded-md border border-destructive px-2 py-0.5 text-[11px] font-semibold text-destructive"
                    >
                      {item.providerRefundId !== null
                        ? "Refund pending at provider"
                        : "Refund required"}
                    </span>
                  ) : null}
                </div>

                <div className="flex items-center justify-between gap-2 border-t border-border/60 pt-2.5">
                  <button
                    type="button"
                    onClick={() => copyReference(item.id)}
                    aria-label={`Copy booking ID ${item.id}`}
                    className="inline-flex items-center gap-1 font-mono text-[11px] text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {copiedId === item.id ? (
                      <Check
                        aria-hidden="true"
                        className="size-3 text-chart-2"
                      />
                    ) : (
                      <Copy aria-hidden="true" className="size-3" />
                    )}
                    <span>#{item.id.slice(0, 8)}</span>
                  </button>

                  <Button asChild variant="outline" size="xs">
                    <Link
                      href={dashboardBookingDetailHref(item.id)}
                      aria-label={`View booking for ${item.serviceName} on ${item.localDate} at ${item.localStartTime}`}
                    >
                      View details
                    </Link>
                  </Button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      ) : (
        <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
          {filteredItems.map((item) => (
            <li key={item.id}>
              <div
                data-booking-row={item.id}
                className={`grid gap-3 px-4 transition-colors hover:bg-muted/40 md:grid-cols-[13.5rem_minmax(0,1fr)_auto] md:items-center ${
                  density === "compact" ? "py-2.5" : "py-3.5"
                }`}
              >
                <div className="flex flex-col gap-0.5">
                  <span className="font-mono text-xs font-semibold tabular-nums text-foreground">
                    {`${item.localStartTime}–${item.localEndTime}`}{" "}
                    <span className="font-normal text-muted-foreground">
                      {item.zoneLabel}
                    </span>
                  </span>
                  <span className="text-xs text-muted-foreground">
                    {formatDate(item.localDate)} ·{" "}
                    {formatDuration(item.durationMinutes)}
                  </span>
                </div>

                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-sm font-medium text-card-foreground">
                      {item.serviceName}
                    </span>
                    <Badge variant="secondary" className="gap-1.5">
                      <span
                        aria-hidden="true"
                        className={`size-1.5 rounded-full ${bookingStatusDotClass(item.status)}`}
                      />
                      {bookingStatusLabel(item.status)}
                    </Badge>
                    {item.refundRequired ? (
                      <span
                        data-refund-required="true"
                        className="rounded-md border border-destructive px-2 py-0.5 text-[11px] font-semibold text-destructive"
                      >
                        {item.providerRefundId !== null
                          ? "Refund pending at provider"
                          : "Refund required"}
                      </span>
                    ) : null}
                  </div>

                  {density === "compact" ? null : (
                    <p className="truncate text-xs text-muted-foreground">
                      Customer:{" "}
                      <span className="font-medium text-card-foreground">
                        {item.customerName ?? "Hold not yet submitted"}
                      </span>{" "}
                      ·{" "}
                      <span className="font-mono tabular-nums">
                        {item.amountLabel}
                      </span>{" "}
                      · {paymentStatusLabel(item)}
                    </p>
                  )}
                </div>

                <div className="flex shrink-0 items-center justify-end gap-1.5">
                  {hydrated ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="xs"
                      onClick={() => copyReference(item.id)}
                      aria-label={`Copy booking ID ${item.id}`}
                      className="font-mono text-[11px] text-muted-foreground"
                    >
                      {copiedId === item.id ? (
                        <Check
                          aria-hidden="true"
                          className="size-3 text-chart-2"
                        />
                      ) : (
                        <Copy aria-hidden="true" className="size-3" />
                      )}
                      <span className="hidden xl:inline">
                        #{item.id.slice(0, 8)}
                      </span>
                    </Button>
                  ) : null}

                  <Button asChild variant="outline" size="xs">
                    <Link
                      href={dashboardBookingDetailHref(item.id)}
                      aria-label={`View booking for ${item.serviceName} on ${item.localDate} at ${item.localStartTime}`}
                    >
                      View details
                    </Link>
                  </Button>
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
