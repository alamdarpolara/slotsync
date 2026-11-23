import type { Metadata } from "next";
import { UserButton } from "@clerk/nextjs";
import { connection } from "next/server";

import {
  createManualBooking,
  purgeExpiredBookings,
} from "@/app/dashboard/actions/bookings";
import { OwnerBookingsRoute } from "@/components/dashboard/bookings-route";

export const metadata: Metadata = {
  title: "Bookings · Dashboard",
};

type DashboardPageProps = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

export default async function DashboardPage({
  searchParams,
}: DashboardPageProps) {
  await connection();

  return (
    <OwnerBookingsRoute
      searchParams={searchParams}
      accountControl={<UserButton />}
      onCreateManualBooking={createManualBooking}
      onPurgeExpiredBookings={purgeExpiredBookings}
    />
  );
}
