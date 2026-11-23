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
          </Card>
        </section>

        {!read.configured ? (
          <Card
            role="alert"
            data-settings-unconfigured="true"
            className="border-primary/40 bg-card"
          >
            <CardHeader>
              <CardTitle>Complete required settings to get started</CardTitle>
            </CardHeader>
          </Card>
        ) : null}

        {read.misalignedServicesCount > 0 ? (
          <Card
            role="alert"
            data-settings-misaligned-services="true"
            className="border-destructive/45 bg-card"
          >
            <CardHeader>
              <CardTitle>
                {`${read.misalignedServicesCount} off-grid ${read.misalignedServicesCount === 1 ? "service" : "services"} (${read.values.slotIntervalMinutes}m grid)`}
              </CardTitle>
            </CardHeader>
          </Card>
        ) : null}

        <BusinessSettingsForm
          values={read.values}
          bookedServiceImpact={read.bookedServiceImpact}
          timezones={read.timezones}
          onUpdateSettings={onUpdateSettings}
        />

        <div className="grid gap-6 lg:grid-cols-2">
          <Card
            aria-labelledby="integrations-status-heading"
            data-integrations-status=""
            className="border-border bg-card shadow-2xs"
          >
            <CardHeader className="border-b border-border pb-4">
              <CardTitle>
                <h2
                  id="integrations-status-heading"
                  className="flex items-center gap-2 text-base font-semibold text-foreground"
                >
                  <ShieldCheck
                    aria-hidden="true"
                    className="size-4 text-chart-2"
                  />
                  <span>Integrations</span>
                </h2>
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-4">
              <ul className="divide-y divide-border rounded-xl border border-border bg-background">
                {read.integrations.map((item) => (
                  <li
                    key={item.key}
                    data-integration-key={item.key}
                    data-integration-configured={String(item.configured)}
                    className="flex items-center justify-between gap-3 p-3.5"
                  >
                    <span className="text-sm font-medium text-foreground">
                      {item.label}
                    </span>

                    <Badge
                      variant={item.configured ? "default" : "muted"}
                      className="shrink-0"
                    >
                      {item.configured ? "Configured" : "Not configured"}
                    </Badge>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>

          <Card
            aria-labelledby="background-jobs-heading"
            data-background-jobs-card=""
            className="border-border bg-card shadow-2xs"
          >
            <CardHeader className="border-b border-border pb-4">
              <CardTitle>
                <h2
                  id="background-jobs-heading"
                  className="flex items-center gap-2 text-base font-semibold text-foreground"
                >
                  <Activity
                    aria-hidden="true"
                    className="size-4 text-chart-1"
                  />
                  <span>Maintenance sweeps</span>
                </h2>
              </CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-4 pt-4">
              <dl className="grid grid-cols-1 gap-x-4 gap-y-2 rounded-xl border border-border bg-background p-3.5 text-sm sm:grid-cols-[auto_1fr]">
                <dt className="text-muted-foreground">Scheduler</dt>
                <dd className="font-medium text-foreground">
                  {read.scheduler.inAppRunning
                    ? "Running"
                    : read.scheduler.inAppGateEnabled
                      ? "Enabled"
                      : "Disabled"}
                </dd>

                <dt className="text-muted-foreground">Mode</dt>
                <dd className="font-mono text-xs text-muted-foreground">
                  {read.scheduler.inAppGateReason}
                </dd>
              </dl>

              <MaintenanceSweepsForm
                onRunMaintenanceSweeps={onRunMaintenanceSweeps}
              />
            </CardContent>
          </Card>
        </div>
      </div>
    </DashboardShell>
  );
}
