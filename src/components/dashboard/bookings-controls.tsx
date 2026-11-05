"use client";

import { CalendarPlus, Trash2 } from "lucide-react";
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
import { dashboardBookingDetailHref } from "@/lib/links";
import type { CreatedManualBooking } from "@/services/bookings";
import type { ValidationIssue } from "@/validation";

import {
  ActionOutcomeBanner,
  type OwnerActionOutcome,
  type SuccessFeedback,
} from "./action-feedback";

export type CreateManualBookingAction = (
  input: unknown,
) => Promise<OwnerActionOutcome<CreatedManualBooking>>;

export type PurgeExpiredBookingsAction = () => Promise<
  OwnerActionOutcome<{ purgedCount: number }>
>;

export type ManualBookingServiceOption = {
  id: string;
  name: string;
  durationMinutes: number;
  priceLabel: string;
};

const SELECT_CLASS_NAME =
  "h-9 w-full min-w-0 rounded-lg border border-input bg-background px-2.5 py-1 text-sm text-foreground shadow-2xs transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring";

const TEXTAREA_CLASS_NAME =
  "min-h-20 w-full min-w-0 rounded-lg border border-input bg-background px-2.5 py-2 text-sm text-foreground transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring";

function fieldIssueFor(
  issues: ValidationIssue[] | null,
  fieldName: string,
): string | null {
  if (issues === null) {
    return null;
  }

  const matched = issues.find((item) => item.path === fieldName);
  return matched ? matched.message : null;
}

export async function runCreateManualBookingForm(
  onCreateManualBooking: CreateManualBookingAction,
  _previous: OwnerActionOutcome<CreatedManualBooking> | null,
  formData: FormData,
): Promise<OwnerActionOutcome<CreatedManualBooking>> {
  return onCreateManualBooking({
    serviceId: String(formData.get("serviceId") ?? ""),
    date: String(formData.get("date") ?? "").trim(),
    time: String(formData.get("time") ?? "").trim(),
    customerName: String(formData.get("customerName") ?? ""),
    customerEmail: String(formData.get("customerEmail") ?? ""),
    customerPhone: String(formData.get("customerPhone") ?? ""),
    internalNotes: String(formData.get("internalNotes") ?? ""),
  });
}

function describeManualCreateSuccess(): SuccessFeedback {
  return {
    tone: "ok",
    message: "Manual appointment confirmed and reminders scheduled.",
  };
}

function describePurgeSuccess(data: { purgedCount: number }): SuccessFeedback {
  return {
    tone: "ok",
    message:
      data.purgedCount === 0
        ? "No unpaid expired holds needed cleanup."
        : `Purged ${data.purgedCount} unpaid expired ${data.purgedCount === 1 ? "hold" : "holds"}.`,
  };
}

export function BookingsOperatorToolbar({
  today,
  services,
  onCreateManualBooking,
  onPurgeExpiredBookings,
}: {
  today: string;
  services: ManualBookingServiceOption[];
  onCreateManualBooking?: CreateManualBookingAction;
  onPurgeExpiredBookings?: PurgeExpiredBookingsAction;
}) {
  const [composerOpen, setComposerOpen] = useState(false);

  const [createOutcome, submitCreate, createPending] = useActionState(
    async (
      previous: OwnerActionOutcome<CreatedManualBooking> | null,
      formData: FormData,
    ) => {
      if (!onCreateManualBooking) {
        return { status: "denied" } as OwnerActionOutcome<CreatedManualBooking>;
      }
      return runCreateManualBookingForm(
        onCreateManualBooking,
        previous,
        formData,
      );
    },
    null,
  );

  const [purgeOutcome, submitPurge, purgePending] = useActionState(async () => {
    if (!onPurgeExpiredBookings) {
      return { status: "denied" } as OwnerActionOutcome<{
        purgedCount: number;
      }>;
    }
    return onPurgeExpiredBookings();
  }, null);

  if (!onCreateManualBooking && !onPurgeExpiredBookings) {
    return null;
  }

  const issues =
    createOutcome?.status === "invalid" ? createOutcome.issues : null;
  const timeIssue = fieldIssueFor(issues, "time");
  const emailIssue = fieldIssueFor(issues, "customerEmail");
  const phoneIssue = fieldIssueFor(issues, "customerPhone");

  return (
    <div className="flex flex-col gap-3" data-bookings-operator-toolbar="">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          {onCreateManualBooking ? (
            <Button
              type="button"
              size="sm"
              variant="default"
              onClick={() => setComposerOpen(true)}
              aria-expanded={composerOpen}
              disabled={services.length === 0}
            >
              <CalendarPlus aria-hidden="true" className="size-3.5" />
              <span>New manual booking</span>
            </Button>
          ) : null}

          {onPurgeExpiredBookings ? (
            <form action={submitPurge} data-purge-expired-form="">
              <Button
                type="submit"
                size="sm"
                variant="outline"
                disabled={purgePending}
              >
                <Trash2 aria-hidden="true" className="size-3.5" />
                <span>
                  {purgePending
                    ? "Purging expired holds…"
                    : "Purge unpaid expired holds"}
                </span>
              </Button>
            </form>
          ) : null}
        </div>
      </div>

      <ActionOutcomeBanner
        outcome={purgeOutcome}
        describeSuccess={describePurgeSuccess}
      />

      {onCreateManualBooking ? (
        <Sheet open={composerOpen} onOpenChange={setComposerOpen}>
          <SheetContent
            side="right"
            data-manual-booking-card=""
            className="overflow-y-auto"
          >
            <SheetHeader>
              <SheetTitle id="manual-booking-heading">
                New manual booking
              </SheetTitle>
              <SheetDescription className="sr-only">
                Manual appointment form
              </SheetDescription>
            </SheetHeader>

            <div className="flex flex-col gap-4 px-5 pb-6">
              <ActionOutcomeBanner
                outcome={createOutcome}
                describeSuccess={describeManualCreateSuccess}
              />

              {createOutcome?.status === "ok" ? (
                <div>
                  <Button asChild variant="outline" size="sm">
                    <Link
                      href={dashboardBookingDetailHref(
                        createOutcome.data.bookingId,
                      )}
                    >
                      Open created appointment
                    </Link>
                  </Button>
                </div>
              ) : null}

              <form
                action={submitCreate}
                data-manual-booking-form=""
                className="flex flex-col gap-4"
              >
                <label
                  htmlFor="manual-booking-service"
                  className="flex flex-col gap-1.5"
                >
                  <span className="text-xs font-medium text-muted-foreground">
                    Service
                  </span>
                  <select
                    id="manual-booking-service"
                    name="serviceId"
                    defaultValue={services[0]?.id ?? ""}
                    className={SELECT_CLASS_NAME}
                  >
                    {services.map((svc) => (
                      <option key={svc.id} value={svc.id}>
                        {`${svc.name} (${svc.durationMinutes}m · ${svc.priceLabel})`}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="grid gap-4 sm:grid-cols-2">
                  <label
                    htmlFor="manual-booking-date"
                    className="flex flex-col gap-1.5"
                  >
                    <span className="text-xs font-medium text-muted-foreground">
                      Date (YYYY-MM-DD)
                    </span>
                    <Input
                      id="manual-booking-date"
                      name="date"
                      type="date"
                      defaultValue={today}
                    />
                  </label>

                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor="manual-booking-time"
                      className="flex flex-col gap-1.5"
                    >
                      <span className="text-xs font-medium text-muted-foreground">
                        Start time (24h HH:MM)
                      </span>
                      <Input
                        id="manual-booking-time"
                        name="time"
                        type="text"
                        inputMode="numeric"
                        placeholder="10:00"
                        defaultValue="10:00"
                        aria-invalid={timeIssue !== null ? true : undefined}
                      />
                    </label>
                    {timeIssue ? (
                      <p className="text-xs text-destructive">{timeIssue}</p>
                    ) : null}
                  </div>
                </div>

                <label
                  htmlFor="manual-booking-customer-name"
                  className="flex flex-col gap-1.5"
                >
                  <span className="text-xs font-medium text-muted-foreground">
                    Customer full name
                  </span>
                  <Input
                    id="manual-booking-customer-name"
                    name="customerName"
                    type="text"
                    placeholder="Priya Nair"
                  />
                </label>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor="manual-booking-customer-email"
                      className="flex flex-col gap-1.5"
                    >
                      <span className="text-xs font-medium text-muted-foreground">
                        Customer email
                      </span>
                      <Input
                        id="manual-booking-customer-email"
                        name="customerEmail"
                        type="email"
                        placeholder="priya@example.com"
                        aria-invalid={emailIssue !== null ? true : undefined}
                      />
                    </label>
                    {emailIssue ? (
                      <p className="text-xs text-destructive">{emailIssue}</p>
                    ) : null}
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <label
                      htmlFor="manual-booking-customer-phone"
                      className="flex flex-col gap-1.5"
                    >
                      <span className="text-xs font-medium text-muted-foreground">
                        Customer phone
                      </span>
                      <Input
                        id="manual-booking-customer-phone"
                        name="customerPhone"
                        type="tel"
                        placeholder="+919876543210"
                        aria-invalid={phoneIssue !== null ? true : undefined}
                      />
                    </label>
                    {phoneIssue ? (
                      <p className="text-xs text-destructive">{phoneIssue}</p>
                    ) : null}
                  </div>
                </div>

                <label
                  htmlFor="manual-booking-notes"
                  className="flex flex-col gap-1.5"
                >
                  <span className="text-xs font-medium text-muted-foreground">
                    Internal operator notes (optional, private)
                  </span>
                  <textarea
                    id="manual-booking-notes"
                    name="internalNotes"
                    aria-label="Internal operator notes"
                    placeholder="Walk-in deposit collected in person, special prep notes…"
                    className={TEXTAREA_CLASS_NAME}
                  />
                </label>

                <div className="flex items-center justify-end gap-2 pt-2">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setComposerOpen(false)}
                  >
                    Close
                  </Button>
                  <Button type="submit" disabled={createPending}>
                    {createPending
                      ? "Booking appointment…"
                      : "Confirm manual appointment"}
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
