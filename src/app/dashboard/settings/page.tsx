import { UserButton } from "@clerk/nextjs";
import type { Metadata } from "next";
import { connection } from "next/server";

import {
  runOwnerMaintenanceSweeps,
  updateBusinessSettings,
} from "@/app/dashboard/actions/settings";
import { OwnerSettingsRoute } from "@/components/dashboard/settings-route";

export const metadata: Metadata = {
  title: "Settings · Dashboard",
  description:
    "Business settings, timezone, slot interval, hold duration, and system health.",
  robots: { index: false, follow: false },
};

export default async function DashboardSettingsPage() {
  await connection();

  return (
    <OwnerSettingsRoute
      accountControl={<UserButton />}
      onUpdateSettings={updateBusinessSettings}
      onRunMaintenanceSweeps={runOwnerMaintenanceSweeps}
    />
  );
}
