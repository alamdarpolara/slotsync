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

function refundStateText(payment: OwnerBookingPaymentDetail): string {
  if (payment.status === "refunded") {
    return "Refunded";
  }

  if (payment.refundRequired && payment.providerRefundId !== null) {
    return "Refund initiated (awaiting settlement)";
  }

  if (payment.refundRequired) {
    return payment.refundAttempt > 0
      ? `Refund required (${payment.refundAttempt} ${payment.refundAttempt === 1 ? "attempt" : "attempts"} so far)`
      : "Refund required";
  }

  return "Not required";
}

function inactiveActionsExplanation(booking: OwnerBookingDetail): string {
  if (booking.status === "confirmed" && booking.hasStarted) {
    return "This appointment has already started (or passed) and can no longer be cancelled or rescheduled.";
  }

  if (booking.status === "cancelled") {
    if (booking.payment?.status === "refunded") {
      return "This booking is cancelled and its payment has been refunded.";
    }

    if (
      booking.payment?.refundRequired &&
      booking.payment.providerRefundId !== null
    ) {
      return "This booking is cancelled and a provider refund is awaiting settlement.";
    }

    return "This booking is already cancelled and no refund retry is pending.";
  }

  if (booking.status === "expired") {
    if (booking.payment?.status === "refunded") {
      return "This hold expired and the late payment was refunded.";
    }

    if (
      booking.payment?.refundRequired &&
      booking.payment.providerRefundId !== null
    ) {
      return "This hold expired and a provider refund is awaiting settlement.";
    }

    return "This hold expired before a booking was confirmed.";
  }

  return "Only upcoming confirmed bookings can be cancelled or rescheduled by the owner.";
}

export async function OwnerBookingDetailRoute({
  params,
  accountControl = null,
  readOptions,
  onCancel,
  onRetryRefund,
  onRetryReminder,
  onReschedule,
  onSaveNotes,
  onDeleteExpired,
}: {
  params: Promise<{ id: string }>;
  accountControl?: ReactNode;
  readOptions?: OwnerBookingsReadOptions;
  onCancel: CancelBookingAction;
  onRetryRefund: RetryBookingRefundAction;
  onRetryReminder?: RetryBookingReminderAction;
  onReschedule?: RescheduleBookingAction;
  onSaveNotes?: SaveBookingNotesAction;
  onDeleteExpired?: DeleteTerminalBookingAction;
}) {
  const gate = await guardDashboardPage();

  if (!gate.allowed) {
    return gate.deniedView;
  }

  const { id } = await params;
  const detail = await readOwnerBookingDetail(id, readOptions);

  if (detail.state === "not_found") {
    notFound();
  }

  if (detail.state === "not_configured") {
    return (
      <DashboardShell
        current="bookings"
        title="Booking detail"
        description="Complete business configuration before viewing booking records."
        ownerEmail={gate.owner.email}
        accountControl={accountControl}
      >
        <Card>
          <CardHeader>
            <CardTitle>Business settings are not configured</CardTitle>
            <CardDescription>
              Configure the single business row before viewing booking details.
            </CardDescription>
          </CardHeader>
        </Card>
      </DashboardShell>
    );
  }

  const { business, booking } = detail;
  const showRefundRequiredBadge =
    booking.payment !== null &&
    booking.payment.refundRequired &&
    booking.payment.status !== "refunded";
  const hasInteractiveControls =
    booking.canCancel ||
    booking.canRetryRefund ||
    Boolean(booking.canReschedule && onReschedule) ||
    Boolean(booking.canDelete && onDeleteExpired);

  return (
    <DashboardShell
      current="bookings"
      title={booking.serviceName}
      description={`${formatDate(booking.localDate)}, ${booking.localStartTime}–${booking.localEndTime} (${booking.zoneLabel} · ${business.timezone})`}
      ownerEmail={gate.owner.email}
      businessName={business.name}
      timezoneLabel={`${business.timezone} (${booking.zoneLabel})`}
      accountControl={accountControl}
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <Button asChild variant="outline" size="sm">
              <Link href={DASHBOARD_PATH}>Back to bookings</Link>
            </Button>
            <span className="inline-flex items-center rounded-md border border-border bg-secondary px-2.5 py-0.5 text-xs font-medium text-secondary-foreground">
              {STATUS_LABEL[booking.status]}
            </span>
            {booking.status === "confirmed" && booking.hasStarted ? (
              <span
                data-booking-started="true"
                className="inline-flex items-center rounded-md border border-border bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground"
              >
                Started / Completed
              </span>
            ) : null}
            {showRefundRequiredBadge ? (
              <span
                data-refund-required="true"
                className="inline-flex items-center rounded-md bg-destructive px-2.5 py-0.5 text-xs font-semibold text-destructive-foreground"
              >
                Refund required
              </span>
            ) : null}
          </div>

          {booking.status !== "expired" ? (
            <Button asChild variant="outline" size="sm">
              <a
                href={dashboardBookingsIcsHref({ bookingId: booking.id })}
                download
              >
                Download .ics
              </a>
            </Button>
          ) : null}
        </div>

        <div className="grid gap-5 md:grid-cols-2">
          <Card aria-labelledby="booking-appointment-heading">
            <CardHeader>
              <CardTitle>
                <h2
                  id="booking-appointment-heading"
                  className="text-base font-medium text-foreground"
                >
                  Appointment
                </h2>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2.5 text-sm">
                <dt className="text-muted-foreground">Booking ID</dt>
                <dd className="flex min-w-0 items-center justify-between gap-2 font-mono text-xs break-all text-foreground">
                  <span>{booking.id}</span>
                  <CopyButton value={booking.id} label="booking ID" />
                </dd>

                <dt className="text-muted-foreground">Date</dt>
                <dd className="text-foreground">
                  <time dateTime={booking.localDate}>
                    {formatDate(booking.localDate)}
                  </time>
                </dd>

                <dt className="text-muted-foreground">Time</dt>
                <dd className="font-mono text-xs tabular-nums text-foreground sm:text-sm">
                  <time dateTime={booking.startsAt.toISOString()}>
                    {`${booking.localStartTime}–${booking.localEndTime}`}
                  </time>{" "}
                  <span className="font-sans text-muted-foreground">
                    {`(${booking.zoneLabel})`}
                  </span>
                </dd>

                <dt className="text-muted-foreground">Duration</dt>
                <dd className="text-foreground">
                  {formatDuration(booking.durationMinutes)}
                </dd>

                <dt className="text-muted-foreground">Buffer</dt>
                <dd className="text-foreground">
                  {booking.bufferMinutes > 0
                    ? formatDuration(booking.bufferMinutes)
                    : "None"}
                </dd>

                <dt className="text-muted-foreground">Status</dt>
                <dd className="text-foreground">
                  {STATUS_LABEL[booking.status]}
                </dd>

                {booking.status === "pending" &&
                booking.localHoldExpiresAt !== null &&
                booking.holdExpiresAt !== null ? (
                  <>
                    <dt className="text-muted-foreground">Hold expires</dt>
                    <dd className="text-foreground">
                      <time dateTime={booking.holdExpiresAt.toISOString()}>
                        {`${formatDate(booking.localHoldExpiresAt.date)} at ${booking.localHoldExpiresAt.time}`}
                      </time>
                    </dd>
                  </>
                ) : null}
              </dl>
            </CardContent>
          </Card>

          <Card
            aria-labelledby="booking-customer-heading"
            data-booking-customer=""
          >
            <CardHeader>
              <CardTitle>
                <h2
                  id="booking-customer-heading"
                  className="text-base font-medium text-foreground"
                >
                  Customer
                </h2>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2.5 text-sm">
                <dt className="text-muted-foreground">Name</dt>
                <dd className="min-w-0 break-words font-medium text-foreground">
                  {booking.customerName ?? "Not provided yet"}
                </dd>

                <dt className="text-muted-foreground">Email</dt>
                <dd className="flex min-w-0 items-center justify-between gap-2 break-all text-foreground">
                  <span>{booking.customerEmail ?? "Not provided yet"}</span>
                  {booking.customerEmail ? (
                    <CopyButton
                      value={booking.customerEmail}
                      label="customer email"
                    />
                  ) : null}
                </dd>

                <dt className="text-muted-foreground">Phone</dt>
                <dd className="flex min-w-0 items-center justify-between gap-2 break-words text-foreground">
                  <span>{booking.customerPhone ?? "Not provided yet"}</span>
                  {booking.customerPhone ? (
                    <CopyButton
                      value={booking.customerPhone}
                      label="customer phone"
                    />
                  ) : null}
                </dd>
              </dl>
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-5 md:grid-cols-2">
          <Card
            aria-labelledby="booking-payment-heading"
            data-booking-payment=""
          >
            <CardHeader>
              <CardTitle>
                <h2
                  id="booking-payment-heading"
                  className="text-base font-medium text-foreground"
                >
                  Payment &amp; refund
                </h2>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {booking.payment === null ? (
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2.5 text-sm">
                  <dt className="text-muted-foreground">Amount</dt>
                  <dd className="font-mono font-medium tabular-nums text-foreground">
                    {booking.amountLabel}
                  </dd>

                  <dt className="text-muted-foreground">Payment</dt>
                  <dd className="text-muted-foreground">
                    No payment order recorded for this booking.
                  </dd>
                </dl>
              ) : (
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2.5 text-sm">
                  <dt className="text-muted-foreground">Amount</dt>
                  <dd className="font-mono font-medium tabular-nums text-foreground">
                    {booking.payment.amountLabel}
                  </dd>

                  <dt className="text-muted-foreground">Provider</dt>
                  <dd className="text-foreground">
                    {formatProviderName(booking.payment.provider)}
                  </dd>

                  <dt className="text-muted-foreground">Payment status</dt>
                  <dd className="text-foreground">
                    {PAYMENT_STATUS_LABEL[booking.payment.status]}
                  </dd>

                  <dt className="text-muted-foreground">Refund status</dt>
                  <dd className="text-foreground">
                    {refundStateText(booking.payment)}
                  </dd>

                  <dt className="text-muted-foreground">Provider order ID</dt>
                  <dd className="flex min-w-0 items-center justify-between gap-2 font-mono text-xs break-all text-foreground">
                    <span>{booking.payment.orderId ?? "—"}</span>
                    {booking.payment.orderId ? (
                      <CopyButton
                        value={booking.payment.orderId}
                        label="provider order ID"
                      />
                    ) : null}
                  </dd>

                  <dt className="text-muted-foreground">Payment reference</dt>
                  <dd className="flex min-w-0 items-center justify-between gap-2 font-mono text-xs break-all text-foreground">
                    <span>{booking.payment.paymentReferenceId ?? "—"}</span>
                    {booking.payment.paymentReferenceId ? (
                      <CopyButton
                        value={booking.payment.paymentReferenceId}
                        label="payment reference"
                      />
                    ) : null}
                  </dd>

                  <dt className="text-muted-foreground">Refund reference</dt>
                  <dd className="flex min-w-0 items-center justify-between gap-2 font-mono text-xs break-all text-foreground">
                    <span>{booking.payment.providerRefundId ?? "—"}</span>
                    {booking.payment.providerRefundId ? (
                      <CopyButton
                        value={booking.payment.providerRefundId}
                        label="refund reference"
                      />
                    ) : null}
                  </dd>
                </dl>
              )}
            </CardContent>
          </Card>

          <Card
            aria-labelledby="booking-reminders-heading"
            data-booking-reminders=""
          >
            <CardHeader>
              <CardTitle>
                <h2
                  id="booking-reminders-heading"
                  className="text-base font-medium text-foreground"
                >
                  Notifications &amp; reminders
                </h2>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {booking.reminders.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No reminder rows are scheduled for this record.
                </p>
              ) : (
                <ul className="divide-y divide-border rounded-lg border border-border">
                  {booking.reminders.map((rem) => (
                    <li
                      key={rem.id}
                      data-reminder-row={rem.channel}
                      data-reminder-status={rem.status}
                      className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="flex flex-col gap-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-medium text-foreground">
                            {reminderChannelLabel(rem.channel)}
                          </span>
                          <span
                            className={`rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                              rem.status === "failed"
                                ? "bg-destructive text-destructive-foreground"
                                : "border border-border bg-secondary text-secondary-foreground"
                            }`}
                          >
                            {reminderStatusLabel(rem.status)}
                          </span>
                        </div>

                        <p className="text-xs text-muted-foreground">
                          {rem.localSentAt !== null
                            ? `Sent ${rem.localSentAt.date} ${rem.localSentAt.time}`
                            : `Scheduled ${rem.localScheduledAt.date} ${rem.localScheduledAt.time}`}{" "}
                          · {rem.attempts}{" "}
                          {rem.attempts === 1 ? "attempt" : "attempts"}
                          {rem.failureCode ? ` · ${rem.failureCode}` : ""}
                        </p>
                      </div>

                      {rem.canRetry && onRetryReminder ? (
                        <ReminderRetryControl
                          bookingId={booking.id}
                          reminderId={rem.id}
                          channel={reminderChannelLabel(rem.channel)}
                          onRetryReminder={onRetryReminder}
                        />
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>
        </div>

        {onSaveNotes ? (
          <Card aria-labelledby="booking-notes-heading" data-booking-notes="">
            <CardHeader>
              <CardTitle>
                <h2
                  id="booking-notes-heading"
                  className="text-base font-medium text-foreground"
                >
                  Internal operator notes
                </h2>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <BookingNotesForm
                bookingId={booking.id}
                initialNotes={booking.internalNotes}
                onSaveNotes={onSaveNotes}
              />
            </CardContent>
          </Card>
        ) : null}

        <Card aria-labelledby="booking-actions-heading" data-booking-actions="">
          <CardHeader>
            <CardTitle>
              <h2
                id="booking-actions-heading"
                className="text-base font-medium text-foreground"
              >
                Operator actions
              </h2>
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-4">
            <BookingDetailControls
              bookingId={booking.id}
              localDate={booking.localDate}
              localStartTime={booking.localStartTime}
              canCancel={booking.canCancel}
              canReschedule={booking.canReschedule}
              canDelete={booking.canDelete}
              canRetryRefund={booking.canRetryRefund}
              onCancel={onCancel}
              onRetryRefund={onRetryRefund}
              onReschedule={onReschedule}
              onDeleteExpired={onDeleteExpired}
            />

            {!hasInteractiveControls ? (
              <p className="text-sm text-muted-foreground">
                {inactiveActionsExplanation(booking)}
              </p>
            ) : null}
          </CardContent>
        </Card>
      </div>
    </DashboardShell>
  );
}
