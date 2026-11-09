import type { ReactNode } from "react";
import {
  AlertTriangle,
  CalendarCheck2,
  ClockAlert,
  Download,
  RefreshCw,
  Sparkles,
  Wallet,
} from "lucide-react";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { addDays } from "@/lib/dates";
import { formatDate } from "@/lib/format";
import {
  DASHBOARD_PATH,
  DASHBOARD_SETTINGS_PATH,
  dashboardBookingsCsvHref,
  dashboardBookingsHref,
  dashboardBookingsIcsHref,
} from "@/lib/links";
import {
  readOwnerBookings,
  type OwnerBookingListItem,
  type OwnerBookingsReadOptions,
  type OwnerPaymentsOverview,
} from "@/services/bookings";
import { readOwnerCatalogue } from "@/services/services";

import { AnalyticsCharts } from "./analytics-charts";
import {
  BookingsOperatorToolbar,
  type CreateManualBookingAction,
  type ManualBookingServiceOption,
  type PurgeExpiredBookingsAction,
} from "./bookings-controls";
import { BookingsListInteractive } from "./bookings-list-client";
import { DashboardShell, guardDashboardPage } from "./shell";

const STATUS_OPTIONS = [
  { value: "", label: "All statuses" },
  { value: "confirmed", label: "Confirmed" },
  { value: "pending", label: "Pending hold" },
  { value: "cancelled", label: "Cancelled" },
  { value: "expired", label: "Expired hold" },
] as const;

const SELECT_CLASS_NAME =
  "h-8 w-full min-w-0 rounded-lg border border-input bg-background px-2.5 py-1 text-sm text-foreground transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring";

function matchCountSummary(
  totalCount: number,
  page: number,
  pageSize: number,
  shownCount: number,
): string {
  if (totalCount === 0) {
    return "0 matching bookings";
  }

  if (shownCount === 0) {
    return `${totalCount} matching ${totalCount === 1 ? "booking" : "bookings"} (none on page ${page})`;
  }

  const first = (page - 1) * pageSize + 1;
  const last = first + shownCount - 1;

  return `Showing ${first}–${last} of ${totalCount} matching ${totalCount === 1 ? "booking" : "bookings"}`;
}

function TodayAgendaStrip({
  today,
  items,
  refundAttentionCount,
}: {
  today: string;
  items: readonly OwnerBookingListItem[];
  refundAttentionCount: number;
}) {
  const todayConfirmed = items.filter(
    (item) => item.localDate === today && item.status === "confirmed",
  );
  const activeHolds = items.filter((item) => item.status === "pending");
  const upcomingConfirmed = items.find(
    (item) => item.status === "confirmed" && item.localDate >= today,
  );

  return (
    <section
      aria-label="Today agenda pulse"
      data-today-agenda="true"
      className="flex flex-col gap-2.5 rounded-xl border border-border bg-card px-4 py-3 shadow-2xs sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
    >
      <div className="flex flex-wrap items-center gap-3 text-xs">
        <span className="inline-flex items-center gap-1.5 font-medium text-foreground">
          <CalendarCheck2 aria-hidden="true" className="size-4 text-chart-2" />
          <span>Today ({formatDate(today)})</span>
        </span>

        <Badge variant="secondary" className="font-mono text-[11px]">
          {todayConfirmed.length} confirmed today
        </Badge>

        {activeHolds.length > 0 ? (
          <Badge variant="outline" className="font-mono text-[11px]">
            {activeHolds.length} active{" "}
            {activeHolds.length === 1 ? "hold" : "holds"}
          </Badge>
        ) : null}

        {refundAttentionCount > 0 ? (
          <Badge
            variant="outline"
            className="border-destructive/60 font-mono text-[11px] text-destructive"
          >
            {refundAttentionCount} refund{" "}
            {refundAttentionCount === 1 ? "action" : "actions"}
          </Badge>
        ) : null}
      </div>

      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Sparkles aria-hidden="true" className="size-3.5 text-primary" />
        {upcomingConfirmed ? (
          <span>
            Next confirmed:{" "}
            <strong className="font-medium text-foreground">
              {upcomingConfirmed.serviceName}
            </strong>{" "}
            ({upcomingConfirmed.localDate} · {upcomingConfirmed.localStartTime})
          </span>
        ) : (
          <span>No confirmed sessions remaining in this window</span>
        )}
      </div>
    </section>
  );
}

function PaymentsOverviewStrip({
  overview,
}: {
  overview: OwnerPaymentsOverview;
}) {
  return (
    <section
      aria-label="Payments and revenue overview"
      data-payments-overview="true"
      className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4"
    >
      <Card size="sm" className="border-border bg-card shadow-2xs">
        <CardContent className="flex flex-col gap-1.5 pt-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
              Captured revenue
            </span>
            <Wallet aria-hidden="true" className="size-3.5 text-chart-2" />
          </div>
          <span
            data-kpi-captured-revenue=""
            className="font-mono text-lg font-semibold tabular-nums text-foreground sm:text-2xl"
          >
            {overview.capturedRevenueLabel}
          </span>
          <span className="text-xs text-muted-foreground">
            {`${overview.capturedCount} settled ${overview.capturedCount === 1 ? "payment" : "payments"}`}
          </span>
        </CardContent>
      </Card>

      <Card size="sm" className="border-border bg-card shadow-2xs">
        <CardContent className="flex flex-col gap-1.5 pt-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
              Pending refunds
            </span>
            <RefreshCw aria-hidden="true" className="size-3.5 text-chart-3" />
          </div>
          <span
            data-kpi-pending-refunds=""
            className="font-mono text-lg font-semibold tabular-nums text-foreground sm:text-2xl"
          >
            {overview.pendingRefundsCount}
          </span>
        </CardContent>
      </Card>

      <Card size="sm" className="border-border bg-card shadow-2xs">
        <CardContent className="flex flex-col gap-1.5 pt-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
              Refunds needing retry
            </span>
            <AlertTriangle
              aria-hidden="true"
              className={`size-3.5 ${
                overview.refundsNeedingRetryCount > 0
                  ? "text-destructive"
                  : "text-muted-foreground"
              }`}
            />
          </div>
          <span
            data-kpi-refund-retries=""
            className={`font-mono text-lg font-semibold tabular-nums sm:text-2xl ${
              overview.refundsNeedingRetryCount > 0
                ? "text-destructive"
                : "text-foreground"
            }`}
          >
            {overview.refundsNeedingRetryCount}
          </span>
        </CardContent>
      </Card>

      <Card size="sm" className="border-border bg-card shadow-2xs">
        <CardContent className="flex flex-col gap-1.5 pt-1">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-medium tracking-wider text-muted-foreground uppercase">
              Stuck orders (&gt;30m)
            </span>
            <ClockAlert
              aria-hidden="true"
              className="size-3.5 text-muted-foreground"
            />
          </div>
          <span
            data-kpi-stuck-orders=""
            className="font-mono text-lg font-semibold tabular-nums text-foreground sm:text-2xl"
          >
            {overview.stuckCreatedCount}
          </span>
        </CardContent>
      </Card>
    </section>
  );
}

function FilterForm({
  from,
  to,
  status,
  today,
  showQuickActions = true,
}: {
  from: string;
  to: string;
  status: string | null;
  today: string;
  showQuickActions?: boolean;
}) {
  const csvHref = dashboardBookingsCsvHref({ from, to, status });
  const icsHref = dashboardBookingsIcsHref({ from, to, status });

  return (
    <Card aria-labelledby="bookings-filter-heading" size="sm">
      <CardHeader>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <CardTitle>
            <h2
              id="bookings-filter-heading"
              className="font-heading text-sm leading-snug font-semibold text-foreground"
            >
              Schedule filter &amp; exports
            </h2>
          </CardTitle>

          {showQuickActions ? (
            <div className="flex flex-wrap items-center gap-1.5">
              <Button asChild variant="outline" size="xs">
                <a href={csvHref} download>
                  <Download aria-hidden="true" className="size-3" />
                  <span>Export CSV</span>
                </a>
              </Button>
              <Button asChild variant="outline" size="xs">
                <a href={icsHref} download>
                  <Download aria-hidden="true" className="size-3" />
                  <span>Export .ics</span>
                </a>
              </Button>
            </div>
          ) : null}
        </div>
      </CardHeader>

      <CardContent className="flex flex-col gap-3">
        <form
          method="get"
          action={DASHBOARD_PATH}
          className="grid grid-cols-1 gap-3 sm:grid-cols-3 lg:grid-cols-4"
        >
          <label
            htmlFor="bookings-filter-from"
            className="flex min-w-0 flex-col gap-1.5"
          >
            <span className="text-xs leading-none font-medium text-muted-foreground select-none">
              From date
            </span>
            <Input
              id="bookings-filter-from"
              name="from"
              type="date"
              defaultValue={from}
            />
          </label>

          <label
            htmlFor="bookings-filter-to"
            className="flex min-w-0 flex-col gap-1.5"
          >
            <span className="text-xs leading-none font-medium text-muted-foreground select-none">
              To date
            </span>
            <Input
              id="bookings-filter-to"
              name="to"
              type="date"
              defaultValue={to}
            />
          </label>

          <label
            htmlFor="bookings-filter-status"
            className="flex min-w-0 flex-col gap-1.5"
          >
            <span className="text-xs leading-none font-medium text-muted-foreground select-none">
              Booking status
            </span>
            <select
              id="bookings-filter-status"
              name="status"
              defaultValue={status ?? ""}
              className={SELECT_CLASS_NAME}
            >
              {STATUS_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          <div className="flex flex-wrap items-end gap-2">
            <Button type="submit" size="sm">
              Apply filters
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href={DASHBOARD_PATH}>Reset</Link>
            </Button>
          </div>
        </form>

        {showQuickActions ? (
          <div className="flex flex-wrap items-center gap-1.5 border-t border-border pt-2.5">
            <span className="text-[11px] font-medium text-muted-foreground">
              Quick jump:
            </span>
            <Button asChild variant="ghost" size="xs">
              <Link
                href={dashboardBookingsHref({
                  from: today,
                  to: today,
                  status,
                })}
              >
                Today
              </Link>
            </Button>
            <Button asChild variant="ghost" size="xs">
              <Link
                href={dashboardBookingsHref({
                  from: today,
                  to: addDays(today, 7),
                  status,
                })}
              >
                Next 7 days
              </Link>
            </Button>
            <Button asChild variant="ghost" size="xs">
              <Link
                href={dashboardBookingsHref({
                  from,
                  to,
                  status: "confirmed",
                })}
              >
                Confirmed only
              </Link>
            </Button>
            <Button asChild variant="ghost" size="xs">
              <Link
                href={dashboardBookingsHref({
                  from,
                  to,
                  status: "cancelled",
                })}
              >
                Cancelled &amp; refunds
              </Link>
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

export async function OwnerBookingsRoute({
  searchParams,
  accountControl,
  readOptions,
  onCreateManualBooking,
  onPurgeExpiredBookings,
}: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
  accountControl?: ReactNode;
  readOptions?: OwnerBookingsReadOptions;
  onCreateManualBooking?: CreateManualBookingAction;
  onPurgeExpiredBookings?: PurgeExpiredBookingsAction;
}) {
  const gate = await guardDashboardPage();

  if (!gate.allowed) {
    return gate.deniedView;
  }

  const rawQuery = searchParams ? await searchParams : {};
  const [read, catalogue] = await Promise.all([
    readOwnerBookings(rawQuery, readOptions),
    onCreateManualBooking ? readOwnerCatalogue() : Promise.resolve(null),
  ]);

  if (read.state === "not_configured") {
    return (
      <DashboardShell
        current="bookings"
        title="Bookings"
        description="Review upcoming and past appointments."
        ownerEmail={gate.owner.email}
        accountControl={accountControl}
      >
        <Card role="alert">
          <CardHeader>
            <CardTitle>Business setup required</CardTitle>
            <CardDescription>
              {read.issues[0]?.message ??
                "Configure business settings before reading bookings."}
            </CardDescription>
          </CardHeader>
          <CardFooter>
            <Button asChild size="sm">
              <Link href={DASHBOARD_SETTINGS_PATH}>
                Configure business settings
              </Link>
            </Button>
          </CardFooter>
        </Card>
      </DashboardShell>
    );
  }

  if (read.state === "invalid_query") {
    return (
      <DashboardShell
        current="bookings"
        title="Bookings"
        description="Review upcoming and past appointments."
        ownerEmail={gate.owner.email}
        businessName={read.business.name}
        timezoneLabel={read.business.timezone}
        accountControl={accountControl}
      >
        <Card role="alert" data-bookings-state="invalid_query">
          <CardHeader>
            <CardTitle>Invalid booking filter</CardTitle>
            <CardDescription>
              {read.issues
                .map((entry) =>
                  entry.path
                    ? `${entry.path}: ${entry.message}`
                    : entry.message,
                )
                .join(" · ")}
            </CardDescription>
          </CardHeader>
          <CardFooter>
            <Button asChild variant="outline">
              <Link href={DASHBOARD_PATH}>Reset to default window</Link>
            </Button>
          </CardFooter>
        </Card>

        <FilterForm
          from={read.defaults.from}
          to={read.defaults.to}
          status={read.defaults.status}
          today={read.business.today}
          showQuickActions={false}
        />
      </DashboardShell>
    );
  }

  const {
    analytics,
    business,
    filter,
    items,
    paymentsOverview,
    totalCount,
    totalPages,
  } = read;
  const previousHref =
    filter.page > 1
      ? dashboardBookingsHref({
          from: filter.from,
          to: filter.to,
          status: filter.status,
          page: filter.page - 1,
        })
      : null;
  const nextHref =
    filter.page < totalPages
      ? dashboardBookingsHref({
          from: filter.from,
          to: filter.to,
          status: filter.status,
          page: filter.page + 1,
        })
      : null;

  const bookableServiceOptions: ManualBookingServiceOption[] =
    catalogue?.services
      .filter((svc) => svc.fitsGrid !== false && svc.priceFormattable)
      .map((svc) => ({
        id: svc.id,
        name: svc.name,
        durationMinutes: svc.durationMinutes,
        priceLabel: svc.formattedPrice ?? svc.storedPriceLabel,
      })) ?? [];

  return (
    <DashboardShell
      current="bookings"
      title="Bookings"
      description="Bounded schedule and payment ledger in your business timezone. Customer email and phone appear only on individual booking detail pages."
      ownerEmail={gate.owner.email}
      businessName={business.name}
      timezoneLabel={`${business.timezone} · ${business.zoneLabel}`}
      accountControl={accountControl}
    >
      <TodayAgendaStrip
        today={business.today}
        items={items}
        refundAttentionCount={paymentsOverview.refundsNeedingRetryCount}
      />

      <PaymentsOverviewStrip overview={paymentsOverview} />

      <AnalyticsCharts
        analytics={analytics}
        from={filter.from}
        to={filter.to}
        timezone={business.timezone}
      />

      <BookingsOperatorToolbar
        today={business.today}
        services={bookableServiceOptions}
        onCreateManualBooking={onCreateManualBooking}
        onPurgeExpiredBookings={onPurgeExpiredBookings}
      />

      <FilterForm
        from={filter.from}
        to={filter.to}
        status={filter.status}
        today={business.today}
      />

      <section
        aria-labelledby="bookings-results-heading"
        className="flex flex-col gap-3"
        data-bookings-state="ready"
        data-total-count={String(totalCount)}
      >
        <div className="flex flex-col gap-1 sm:flex-row sm:items-baseline sm:justify-between">
          <h2
            id="bookings-results-heading"
            className="text-base font-semibold text-foreground"
          >
            {matchCountSummary(
              totalCount,
              filter.page,
              filter.pageSize,
              items.length,
            )}
          </h2>
          <p className="font-mono text-xs text-muted-foreground">
            {filter.from} → {filter.to} ({business.timezone})
          </p>
        </div>

        {items.length === 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>No bookings in this window</CardTitle>
            </CardHeader>
          </Card>
        ) : (
          <BookingsListInteractive items={items} />
        )}

        {previousHref !== null || nextHref !== null ? (
          <nav
            aria-label="Bookings pagination"
            className="flex items-center justify-between gap-4 pt-2"
          >
            <p className="text-xs text-muted-foreground">
              Page {filter.page} of {totalPages}
            </p>
            <div className="flex items-center gap-2">
              {previousHref !== null ? (
                <Button asChild variant="outline" size="sm">
                  <Link href={previousHref}>Previous page</Link>
                </Button>
              ) : null}
              {nextHref !== null ? (
                <Button asChild variant="outline" size="sm">
                  <Link href={nextHref}>Next page</Link>
                </Button>
              ) : null}
            </div>
          </nav>
        ) : null}
      </section>
    </DashboardShell>
  );
}
