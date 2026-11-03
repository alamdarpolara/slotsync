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
