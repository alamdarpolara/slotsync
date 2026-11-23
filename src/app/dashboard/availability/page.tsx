import { UserButton } from "@clerk/nextjs";
import type { Metadata } from "next";
import { connection } from "next/server";

import {
  addExceptionBlock,
  removeExceptionBlock,
  updateExceptionBlock,
  updateWeeklyHours,
} from "@/app/dashboard/actions/availability";
import { OwnerAvailabilityRoute } from "@/components/dashboard/availability-route";

export const metadata: Metadata = {
  title: "Availability · Dashboard",
  description: "Owner weekly opening hours and date-specific exception blocks.",
  robots: { index: false, follow: false },
};

export default async function DashboardAvailabilityPage() {
  await connection();

  return (
    <OwnerAvailabilityRoute
      accountControl={<UserButton />}
      onUpdateWeeklyHours={updateWeeklyHours}
      onAddExceptionBlock={addExceptionBlock}
      onUpdateExceptionBlock={updateExceptionBlock}
      onRemoveExceptionBlock={removeExceptionBlock}
    />
  );
}
