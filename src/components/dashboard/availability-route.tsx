import Link from "next/link";
import type { ReactNode } from "react";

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
import { formatDate } from "@/lib/format";
import { DASHBOARD_SETTINGS_PATH } from "@/lib/links";
import { readOwnerAvailability } from "@/services/availability";

import { AvailabilityCapacityChart } from "./availability-chart";
import {
  AddExceptionForm,
  ExceptionRowControls,
  WeeklyHoursEditor,
  type AddExceptionBlockAction,
  type RemoveExceptionBlockAction,
  type UpdateExceptionBlockAction,
  type UpdateWeeklyHoursAction,
} from "./availability-controls";
import { DashboardShell, guardDashboardPage } from "./shell";

export async function OwnerAvailabilityRoute({
  accountControl = null,
  onUpdateWeeklyHours,
  onAddExceptionBlock,
  onUpdateExceptionBlock,
  onRemoveExceptionBlock,
}: {
  accountControl?: ReactNode;
  onUpdateWeeklyHours: UpdateWeeklyHoursAction;
  onAddExceptionBlock: AddExceptionBlockAction;
  onUpdateExceptionBlock?: UpdateExceptionBlockAction;
  onRemoveExceptionBlock: RemoveExceptionBlockAction;
}) {
  const gate = await guardDashboardPage();

  if (!gate.allowed) {
    return gate.deniedView;
  }

  const read = await readOwnerAvailability();

  if (read.state === "not_configured") {
    return (
      <DashboardShell
        current="availability"
        title="Availability"
        description="Configure business settings before editing weekly hours or date exceptions."
        ownerEmail={gate.owner.email}
        accountControl={accountControl}
      >
        <Card>
          <CardHeader>
            <CardTitle>Business settings are not configured</CardTitle>
            <CardDescription>
              Configure the business timezone and slot interval before managing
              availability.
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

  const { business, week, exceptions } = read;

  return (
    <DashboardShell
      current="availability"
      title="Availability"
      ownerEmail={gate.owner.email}
      businessName={business.name}
      timezoneLabel={`${business.timezone} (${business.zoneLabel})`}
      accountControl={accountControl}
    >
      <div className="flex flex-col gap-6">
        <AvailabilityCapacityChart
          week={week}
          slotIntervalMinutes={business.slotIntervalMinutes}
          exceptionCount={exceptions.length}
          timezone={business.timezone}
        />

        <div className="grid items-start gap-6 xl:grid-cols-12">
          <Card
            aria-labelledby="weekly-hours-heading"
            className="xl:col-span-7"
          >
            <CardHeader>
              <CardTitle>
                <h2
                  id="weekly-hours-heading"
                  className="text-base font-medium text-foreground"
                >
                  Weekly hours
                </h2>
              </CardTitle>
            </CardHeader>
            <CardContent>
              <WeeklyHoursEditor
                week={week}
                onUpdateWeeklyHours={onUpdateWeeklyHours}
              />
            </CardContent>
          </Card>

          <Card
            aria-labelledby="date-exceptions-heading"
            className="xl:col-span-5"
          >
            <CardHeader>
              <CardTitle>
                <h2
                  id="date-exceptions-heading"
                  className="text-base font-medium text-foreground"
                >
                  Date exceptions
                </h2>
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-6">
              <AddExceptionForm
                today={business.today}
                onAddExceptionBlock={onAddExceptionBlock}
              />

              <div className="flex flex-col gap-3 border-t border-border pt-6">
                <h3 className="text-sm font-medium text-foreground">
                  {`Scheduled exceptions (${exceptions.length})`}
                </h3>

                {exceptions.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    No upcoming date exceptions.
                  </p>
                ) : (
