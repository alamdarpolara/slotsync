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

export async function runRetryBookingRefundForm(
  onRetryRefund: RetryBookingRefundAction,
  _previous: OwnerActionOutcome<RetriedBookingRefund> | null,
  formData: FormData,
): Promise<OwnerActionOutcome<RetriedBookingRefund>> {
  const bookingId = formData.get("bookingId");

  return onRetryRefund({
    bookingId: typeof bookingId === "string" ? bookingId : "",
  });
}

export async function runRetryBookingReminderForm(
  onRetryReminder: RetryBookingReminderAction,
  _previous: OwnerActionOutcome<RetriedBookingReminder> | null,
  formData: FormData,
): Promise<OwnerActionOutcome<RetriedBookingReminder>> {
  return onRetryReminder({
    bookingId: String(formData.get("bookingId") ?? ""),
    reminderId: String(formData.get("reminderId") ?? ""),
  });
}

export async function runRescheduleBookingForm(
  onReschedule: RescheduleBookingAction,
  _previous: OwnerActionOutcome<RescheduledBooking> | null,
  formData: FormData,
): Promise<OwnerActionOutcome<RescheduledBooking>> {
  return onReschedule({
    bookingId: String(formData.get("bookingId") ?? ""),
    date: String(formData.get("date") ?? "").trim(),
    time: String(formData.get("time") ?? "").trim(),
  });
}

export async function runSaveBookingNotesForm(
  onSaveNotes: SaveBookingNotesAction,
  _previous: OwnerActionOutcome<UpdatedBookingNotes> | null,
  formData: FormData,
): Promise<OwnerActionOutcome<UpdatedBookingNotes>> {
  return onSaveNotes({
    bookingId: String(formData.get("bookingId") ?? ""),
    internalNotes: String(formData.get("internalNotes") ?? ""),
  });
}

export async function runDeleteTerminalBookingForm(
  onDeleteExpired: DeleteTerminalBookingAction,
  _previous: OwnerActionOutcome<DeletedTerminalBooking> | null,
  formData: FormData,
): Promise<OwnerActionOutcome<DeletedTerminalBooking>> {
  return onDeleteExpired({
    bookingId: String(formData.get("bookingId") ?? ""),
  });
}

function describeRefundOutcome(
  refund: RefundOutcome | BookingRefundResult,
): SuccessFeedback {
  switch (refund.status) {
    case "not_applicable":
    case "not_refundable":
      return {
        tone: "ok",
        message: "Booking cancelled. No captured payment required a refund.",
      };
    case "refunded":
      return {
        tone: "ok",
        message: "Refund settled with the payment provider.",
      };
    case "already_refunded":
      return {
        tone: "ok",
        message: "Refund was already settled with the payment provider.",
      };
    case "pending":
      return {
        tone: "ok",
        message:
          "Refund submitted to the payment provider and awaiting settlement.",
      };
    case "in_progress":
      return {
        tone: "ok",
        message: "A refund attempt is already in progress.",
      };
    case "failed":
      return {
        tone: "warning",
        message:
          "Refund attempt did not complete and remains queued for retry.",
      };
  }
}

function describeCancelSuccess(data: CancelledBooking): SuccessFeedback {
  const refundSummary = describeRefundOutcome(data.refund);

  if (data.refund.status === "failed") {
    return {
      tone: "warning",
      message:
        "Booking cancelled, and the refund remains marked for retry because the provider call did not complete.",
    };
  }

  if (
    data.refund.status === "refunded" ||
    data.refund.status === "already_refunded"
  ) {
    return {
      tone: "ok",
      message: "Booking cancelled and payment refunded.",
    };
  }

  if (data.refund.status === "pending") {
    return {
      tone: "ok",
      message:
        "Booking cancelled and refund initiated with the payment provider.",
    };
  }

  return refundSummary;
}

function describeRetrySuccess(data: RetriedBookingRefund): SuccessFeedback {
  return describeRefundOutcome(data.refund);
}

function describeReminderRetrySuccess(
  data: RetriedBookingReminder,
): SuccessFeedback {
  if (data.outcome === "sent") {
    return {
      tone: "ok",
      message: `Delivered ${data.channel} reminder (${data.providerMessageId ?? "confirmed"}).`,
    };
  }

  return {
    tone: "warning",
    message: `Provider returned a transient error; ${data.channel} reminder is queued for background retry.`,
  };
}

function describeRescheduleSuccess(): SuccessFeedback {
  return {
    tone: "ok",
    message:
      "Appointment rescheduled and unsent reminders updated to the new window.",
  };
}

function describeNotesSavedSuccess(data: UpdatedBookingNotes): SuccessFeedback {
  return {
    tone: "ok",
    message:
      data.internalNotes === null
        ? "Cleared internal operator notes."
        : "Saved internal operator notes.",
  };
}

function describeDeleteExpiredSuccess(): SuccessFeedback {
  return {
    tone: "ok",
    message: "Unpaid expired hold removed.",
  };
}

export function ReminderRetryControl({
  bookingId,
  reminderId,
  channel,
  onRetryReminder,
}: {
  bookingId: string;
  reminderId: string;
  channel: string;
  onRetryReminder: RetryBookingReminderAction;
}) {
  const [outcome, submitAction, pending] = useActionState(
    (
      previous: OwnerActionOutcome<RetriedBookingReminder> | null,
      formData: FormData,
    ) => runRetryBookingReminderForm(onRetryReminder, previous, formData),
    null,
  );

  return (
    <div className="flex flex-col items-end gap-2">
      <form action={submitAction} data-booking-retry-reminder-form="">
        <input type="hidden" name="bookingId" value={bookingId} />
        <input type="hidden" name="reminderId" value={reminderId} />
        <Button type="submit" variant="outline" size="xs" disabled={pending}>
          {pending ? "Retrying…" : `Retry ${channel}`}
        </Button>
      </form>
      <ActionOutcomeBanner
        outcome={outcome}
        describeSuccess={describeReminderRetrySuccess}
      />
    </div>
  );
}

export function BookingNotesForm({
  bookingId,
  initialNotes,
  onSaveNotes,
}: {
  bookingId: string;
  initialNotes: string | null;
  onSaveNotes: SaveBookingNotesAction;
}) {
  const [outcome, submitAction, pending] = useActionState(
    (
      previous: OwnerActionOutcome<UpdatedBookingNotes> | null,
      formData: FormData,
    ) => runSaveBookingNotesForm(onSaveNotes, previous, formData),
    null,
  );

  return (
    <form
      action={submitAction}
      data-booking-notes-form=""
      className="flex flex-col gap-3"
    >
      <input type="hidden" name="bookingId" value={bookingId} />
      <ActionOutcomeBanner
        outcome={outcome}
        describeSuccess={describeNotesSavedSuccess}
      />
      <label htmlFor="booking-internal-notes" className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground">
          Private operator notes (never shown to customers or exported in CSV)
        </span>
        <textarea
          id="booking-internal-notes"
          name="internalNotes"
          aria-label="Private operator notes"
          defaultValue={initialNotes ?? ""}
          placeholder="Prep notes, customer preferences, manual payment remarks…"
          className={TEXTAREA_CLASS_NAME}
        />
      </label>
      <div>
        <Button type="submit" variant="secondary" size="sm" disabled={pending}>
          {pending ? "Saving notes…" : "Save notes"}
        </Button>
      </div>
    </form>
  );
}

export function BookingDetailControls({
  bookingId,
  localDate,
  localStartTime,
  canCancel,
  canReschedule = false,
  canDelete = false,
  canRetryRefund,
  onCancel,
  onRetryRefund,
  onReschedule,
  onDeleteExpired,
}: {
  bookingId: string;
  localDate?: string;
  localStartTime?: string;
  canCancel: boolean;
  canReschedule?: boolean;
  canDelete?: boolean;
  canRetryRefund: boolean;
  onCancel: CancelBookingAction;
  onRetryRefund: RetryBookingRefundAction;
  onReschedule?: RescheduleBookingAction;
  onDeleteExpired?: DeleteTerminalBookingAction;
}) {
  const [rescheduleOpen, setRescheduleOpen] = useState(false);

  const [cancelOutcome, submitCancel, cancelPending] = useActionState(
    (
      previous: OwnerActionOutcome<CancelledBooking> | null,
      formData: FormData,
    ) => runCancelBookingForm(onCancel, previous, formData),
    null,
  );
  const [retryOutcome, submitRetry, retryPending] = useActionState(
    (
      previous: OwnerActionOutcome<RetriedBookingRefund> | null,
      formData: FormData,
    ) => runRetryBookingRefundForm(onRetryRefund, previous, formData),
    null,
  );
  const [rescheduleOutcome, submitReschedule, reschedulePending] =
    useActionState(
      (
        previous: OwnerActionOutcome<RescheduledBooking> | null,
        formData: FormData,
      ) =>
        onReschedule
          ? runRescheduleBookingForm(onReschedule, previous, formData)
          : Promise.resolve({
              status: "denied",
            } as OwnerActionOutcome<RescheduledBooking>),
      null,
    );
  const [deleteOutcome, submitDelete, deletePending] = useActionState(
    (
      previous: OwnerActionOutcome<DeletedTerminalBooking> | null,
      formData: FormData,
    ) =>
      onDeleteExpired
        ? runDeleteTerminalBookingForm(onDeleteExpired, previous, formData)
        : Promise.resolve({
            status: "denied",
          } as OwnerActionOutcome<DeletedTerminalBooking>),
    null,
  );

  const showReschedule = Boolean(canReschedule && onReschedule);
  const showDelete = Boolean(canDelete && onDeleteExpired);

  if (
    !canCancel &&
    !canRetryRefund &&
    !showReschedule &&
    !showDelete &&
    cancelOutcome === null &&
    retryOutcome === null &&
    rescheduleOutcome === null &&
    deleteOutcome === null
  ) {
    return null;
  }

  return (
    <div className="flex flex-col gap-4" data-booking-controls="">
      <ActionOutcomeBanner
        outcome={cancelOutcome}
        describeSuccess={describeCancelSuccess}
      />
      <ActionOutcomeBanner
        outcome={retryOutcome}
        describeSuccess={describeRetrySuccess}
      />
      <ActionOutcomeBanner
        outcome={rescheduleOutcome}
        describeSuccess={describeRescheduleSuccess}
      />
      <ActionOutcomeBanner
        outcome={deleteOutcome}
        describeSuccess={describeDeleteExpiredSuccess}
      />

      {deleteOutcome?.status === "ok" ? (
        <div>
          <Button asChild variant="outline" size="sm">
            <Link href={DASHBOARD_PATH}>Return to bookings list</Link>
          </Button>
        </div>
      ) : null}

      {canCancel || canRetryRefund || showReschedule || showDelete ? (
        <div className="flex flex-wrap items-center gap-3">
          {showReschedule ? (
            <Button
              type="button"
              variant="outline"
              size="lg"
              onClick={() => setRescheduleOpen(true)}
              aria-expanded={rescheduleOpen}
            >
              <CalendarClock aria-hidden="true" className="size-4" />
              <span>Reschedule appointment</span>
            </Button>
          ) : null}

          {canCancel ? (
            <form action={submitCancel} data-booking-cancel-form="">
              <input type="hidden" name="bookingId" value={bookingId} />
              <Button
                type="submit"
                size="lg"
                disabled={cancelPending}
                className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              >
                {cancelPending ? "Submitting cancellation…" : "Cancel booking"}
              </Button>
            </form>
          ) : null}

          {canRetryRefund ? (
            <form action={submitRetry} data-booking-retry-refund-form="">
              <input type="hidden" name="bookingId" value={bookingId} />
              <Button
                type="submit"
                variant="secondary"
                size="lg"
                disabled={retryPending}
              >
                {retryPending ? "Submitting refund retry…" : "Retry refund"}
              </Button>
            </form>
          ) : null}

          {showDelete ? (
            <form action={submitDelete} data-booking-delete-form="">
              <input type="hidden" name="bookingId" value={bookingId} />
              <Button
                type="submit"
                variant="outline"
                size="lg"
                disabled={deletePending}
              >
                {deletePending
                  ? "Removing hold…"
                  : "Delete unpaid expired hold"}
              </Button>
            </form>
          ) : null}
        </div>
      ) : null}

      {showReschedule && onReschedule ? (
        <Sheet open={rescheduleOpen} onOpenChange={setRescheduleOpen}>
          <SheetContent side="right" className="overflow-y-auto">
            <SheetHeader>
              <SheetTitle>Reschedule appointment</SheetTitle>
              <SheetDescription className="sr-only">
                Reschedule appointment form
              </SheetDescription>
            </SheetHeader>

            <div className="flex flex-col gap-4 px-5 pb-6">
              <ActionOutcomeBanner
                outcome={rescheduleOutcome}
                describeSuccess={describeRescheduleSuccess}
              />

              <form
                action={submitReschedule}
                data-booking-reschedule-form=""
                className="flex flex-col gap-4"
              >
                <input type="hidden" name="bookingId" value={bookingId} />

                <label
                  htmlFor="reschedule-booking-date"
                  className="flex flex-col gap-1.5"
                >
                  <span className="text-xs font-medium text-muted-foreground">
                    New date (YYYY-MM-DD)
                  </span>
                  <Input
                    id="reschedule-booking-date"
                    name="date"
                    type="date"
                    defaultValue={localDate}
                  />
                </label>

                <label
                  htmlFor="reschedule-booking-time"
                  className="flex flex-col gap-1.5"
                >
                  <span className="text-xs font-medium text-muted-foreground">
                    New start time (24h HH:MM)
                  </span>
                  <Input
                    id="reschedule-booking-time"
                    name="time"
                    type="text"
                    inputMode="numeric"
                    placeholder="11:00"
                    defaultValue={localStartTime}
                  />
                </label>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setRescheduleOpen(false)}
                  >
                    Close
                  </Button>
                  <Button type="submit" disabled={reschedulePending}>
                    {reschedulePending ? "Moving slot…" : "Confirm new time"}
                  </Button>
                </div>
              </form>
            </div>
          </SheetContent>
        </Sheet>
      ) : null}
    </div>
  );
}
