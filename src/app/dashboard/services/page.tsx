import { UserButton } from "@clerk/nextjs";
import type { Metadata } from "next";
import { connection } from "next/server";

import {
  createService,
  deleteService,
  toggleServiceActive,
  updateService,
} from "@/app/dashboard/actions/services";
import { OwnerServicesRoute } from "@/components/dashboard/services-route";

export const metadata: Metadata = {
  title: "Services · Dashboard",
  description: "Owner service catalogue, pricing, durations, and availability.",
  robots: { index: false, follow: false },
};

export default async function DashboardServicesPage() {
  await connection();

  return (
    <OwnerServicesRoute
      accountControl={<UserButton />}
      onCreateService={createService}
      onUpdateService={updateService}
      onToggleServiceActive={toggleServiceActive}
      onDeleteService={deleteService}
    />
  );
}
