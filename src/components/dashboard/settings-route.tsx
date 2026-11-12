import {
  Activity,
  BellRing,
  CalendarClock,
  CreditCard,
  PauseCircle,
  PlayCircle,
  ShieldCheck,
} from "lucide-react";
import type { ReactNode } from "react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { readOwnerSettings } from "@/services/settings";

import {
  BusinessSettingsForm,
  MaintenanceSweepsForm,
  type RunMaintenanceSweepsAction,
  type UpdateBusinessSettingsAction,
} from "./settings-controls";
import { DashboardShell, guardDashboardPage } from "./shell";

export async function OwnerSettingsRoute({
  accountControl = null,
  onUpdateSettings,
  onRunMaintenanceSweeps,
}: {
  accountControl?: ReactNode;
  onUpdateSettings: UpdateBusinessSettingsAction;
  onRunMaintenanceSweeps: RunMaintenanceSweepsAction;
}) {
  const gate = await guardDashboardPage();

  if (!gate.allowed) {
    return gate.deniedView;
  }

  const read = await readOwnerSettings();
  const configuredIntegrations = read.integrations.filter(
    (item) => item.configured,
  ).length;
  const activeReminderChannels =
    (read.values.emailRemindersEnabled ? 1 : 0) +
    (read.values.whatsappRemindersEnabled ? 1 : 0);

  return (
    <DashboardShell
      current="settings"
      title="Settings"
      ownerEmail={gate.owner.email}
      businessName={read.configured ? read.values.businessName : null}
      timezoneLabel={
        read.configured && read.zoneLabel
          ? `${read.values.timezone} · ${read.zoneLabel}`
          : null
      }
      studioClosed={read.values.studioClosed}
      accountControl={accountControl}
    >
      <div className="flex flex-col gap-6">
        <section
          aria-label="Current studio configuration summary"
          data-settings-posture="true"
          className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4"
        >
          <Card size="sm" className="border-border bg-card shadow-2xs">
            <CardContent className="flex flex-col gap-1.5 pt-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                  Studio status
                </span>
                {read.values.studioClosed ? (
                  <PauseCircle
                    aria-hidden="true"
                    className="size-4 text-destructive"
                  />
                ) : (
                  <PlayCircle
                    aria-hidden="true"
                    className="size-4 text-primary"
                  />
                )}
              </div>
              <div className="flex items-center gap-2">
                <span className="truncate font-semibold text-foreground">
                  {read.values.studioClosed
                    ? "Temporarily closed"
                    : "Open for bookings"}
                </span>
                <Badge
                  variant={read.values.studioClosed ? "destructive" : "default"}
                  className="text-[10px]"
                >
                  {read.values.studioClosed ? "Paused" : "Live"}
                </Badge>
              </div>
            </CardContent>
          </Card>

          <Card size="sm" className="border-border bg-card shadow-2xs">
            <CardContent className="flex flex-col gap-1.5 pt-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                  Slot grid
                </span>
                <CalendarClock
                  aria-hidden="true"
                  className="size-4 text-chart-2"
                />
              </div>
              <span className="font-mono text-sm font-semibold text-foreground">
                {read.values.slotIntervalMinutes}m grid ·{" "}
                {read.values.holdMinutes}m hold
              </span>
            </CardContent>
          </Card>

          <Card size="sm" className="border-border bg-card shadow-2xs">
            <CardContent className="flex flex-col gap-1.5 pt-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                  Payment region
                </span>
                <CreditCard
                  aria-hidden="true"
                  className="size-4 text-chart-3"
                />
              </div>
              <span className="font-semibold text-foreground">
                {read.values.paymentRegion === "india" ? "India" : "Worldwide"}
              </span>
            </CardContent>
          </Card>

          <Card size="sm" className="border-border bg-card shadow-2xs">
            <CardContent className="flex flex-col gap-1.5 pt-1">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold tracking-wider text-muted-foreground uppercase">
                  Providers &amp; reminders
                </span>
                <BellRing aria-hidden="true" className="size-4 text-chart-4" />
              </div>
              <span className="font-mono text-sm font-semibold text-foreground">
                {configuredIntegrations}/{read.integrations.length} providers ·{" "}
                {activeReminderChannels}/2 channels
              </span>
            </CardContent>
