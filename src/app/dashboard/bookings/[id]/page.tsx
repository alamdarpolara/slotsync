import { UserButton } from "@clerk/nextjs";
import type { Metadata } from "next";
import { connection } from "next/server";

import {
  cancelBooking,
  deleteTerminalBooking,
  rescheduleBooking,
  retryBookingRefund,
  retryBookingReminder,
  saveBookingNotes,
} from "@/app/dashboard/actions/bookings";
import { OwnerBookingDetailRoute } from "@/components/dashboard/booking-detail-route";

export const metadata: Metadata = {
  title: "Booking detail · Dashboard",
  description:
    "Owner booking record, customer contact details, reminders, and refund status.",
  robots: { index: false, follow: false },
};

type BookingDetailPageProps = Readonly<{
  params: Promise<{ id: string }>;
}>;

export default async function BookingDetailPage({
  params,
}: BookingDetailPageProps) {
  await connection();

  return (
    <OwnerBookingDetailRoute
      params={params}
      accountControl={<UserButton />}
      onCancel={cancelBooking}
      onRetryRefund={retryBookingRefund}
      onRetryReminder={retryBookingReminder}
      onReschedule={rescheduleBooking}
      onSaveNotes={saveBookingNotes}
      onDeleteExpired={deleteTerminalBooking}
    />
  );
}
