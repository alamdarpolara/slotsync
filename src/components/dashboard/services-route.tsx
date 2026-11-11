import Link from "next/link";
import type { ReactNode } from "react";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { DASHBOARD_SETTINGS_PATH } from "@/lib/links";
import {
  readOwnerCatalogue,
  type OwnerServicesOptions,
} from "@/services/services";

import {
  CreateServiceForm,
  OwnerServiceCard,
  type CreateServiceAction,
  type DeleteServiceAction,
  type ToggleServiceActiveAction,
  type UpdateServiceAction,
} from "./services-controls";
import { DashboardShell, guardDashboardPage } from "./shell";

export async function OwnerServicesRoute({
  accountControl = null,
  catalogueOptions,
  onCreateService,
  onUpdateService,
  onToggleServiceActive,
  onDeleteService,
}: {
  accountControl?: ReactNode;
  catalogueOptions?: OwnerServicesOptions;
  onCreateService: CreateServiceAction;
  onUpdateService: UpdateServiceAction;
  onToggleServiceActive: ToggleServiceActiveAction;
  onDeleteService?: DeleteServiceAction;
}) {
  const gate = await guardDashboardPage();

  if (!gate.allowed) {
    return gate.deniedView;
  }

  const catalogue = await readOwnerCatalogue(catalogueOptions);
  const { business, services } = catalogue;
  const activeCount = services.filter((service) => service.active).length;

  return (
    <DashboardShell
      current="services"
      title="Services"
      ownerEmail={gate.owner.email}
      businessName={business.businessName}
      timezoneLabel={business.timezone}
      accountControl={accountControl}
    >
      <div className="flex flex-col gap-8">
        {!business.configured || business.slotIntervalMinutes === null ? (
          <Card>
            <CardHeader>
              <CardTitle>Business settings are not configured</CardTitle>
              <CardDescription>
                Configure the business timezone and slot interval before
                creating or updating services.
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
        ) : (
          <Card aria-labelledby="create-service-heading">
            <CardHeader>
