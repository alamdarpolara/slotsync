"use client";

import {
  AlertTriangle,
  CheckCircle2,
  PauseCircle,
  PlayCircle,
  RotateCcw,
  SlidersHorizontal,
  Sparkles,
} from "lucide-react";
import { useActionState, useState } from "react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  DEFAULT_MAX_BOOKING_HORIZON_DAYS,
  DEFAULT_MIN_BOOKING_NOTICE_MINUTES,
  INDIA_REGION_CURRENCY,
  WORLDWIDE_DEFAULT_CURRENCY,
  type ClockFormat,
  type PaymentRegion,
} from "@/config/booking";
import { cn } from "@/lib/utils";
import type {
  BookedServiceRegionImpact,
  MaintenanceSweepExecution,
  SavedBusinessSettings,
} from "@/services/settings";
import type { ValidationIssue } from "@/validation";

import {
  ActionOutcomeBanner,
  type OwnerActionOutcome,
  type SuccessFeedback,
} from "./action-feedback";

export type UpdateBusinessSettingsAction = (
  input: unknown,
) => Promise<OwnerActionOutcome<SavedBusinessSettings>>;

export type RunMaintenanceSweepsAction = () => Promise<
  OwnerActionOutcome<MaintenanceSweepExecution>
>;

export type SettingsFormValues = {
  businessName: string;
  businessTagline?: string;
  contactEmail?: string;
  contactPhone?: string;
  studioLocationText?: string;
  bookingBannerText?: string;
  studioClosed?: boolean;
  studioClosureMessage?: string;
  timezone: string;
  paymentRegion: PaymentRegion;
  defaultClockFormat?: ClockFormat;
  slotIntervalMinutes: number;
  holdMinutes: number;
  minBookingNoticeMinutes?: number;
  maxBookingHorizonDays?: number;
  showBookingInsights?: boolean;
  showVisitorTimezoneToggle?: boolean;
  emailRemindersEnabled?: boolean;
  whatsappRemindersEnabled?: boolean;
  cancellationPolicyText?: string;
};

const SELECT_CLASS_NAME =
  "h-9 w-full min-w-0 rounded-lg border border-input bg-background px-3 py-1.5 text-sm text-foreground shadow-2xs transition-colors outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring";

const TEXTAREA_CLASS_NAME =
  "min-h-20 w-full min-w-0 rounded-lg border border-input bg-background px-3 py-2 text-sm text-foreground shadow-2xs transition-colors outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring";

const CHECKBOX_CLASS_NAME =
  "size-4 shrink-0 rounded border border-input bg-background accent-primary outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring";

const SLOT_INTERVAL_PRESETS = [15, 30, 45, 60] as const;
const HOLD_MINUTES_PRESETS = [10, 15, 20, 30] as const;

function parseNumericField(value: FormDataEntryValue | null): number {
  const raw = typeof value === "string" ? value.trim() : "";
  return raw.length === 0 ? Number.NaN : Number(raw);
}

function parseCheckboxFlag(formData: FormData, key: string): boolean {
  const raw = formData.get(key);
  return raw === "true" || raw === "on";
}

function fieldIssueFor(
  issues: ValidationIssue[] | null,
  fieldName: string,
): string | null {
  if (issues === null) {
    return null;
  }

  const matched = issues.find((item) => item.path === fieldName);
  return matched ? matched.message : null;
}

function formatPaymentRegionLabel(region: PaymentRegion): string {
  return region === "india" ? "India" : "Worldwide";
}

export async function runUpdateBusinessSettingsForm(
  onUpdateSettings: UpdateBusinessSettingsAction,
  _previous: OwnerActionOutcome<SavedBusinessSettings> | null,
  formData: FormData,
): Promise<OwnerActionOutcome<SavedBusinessSettings>> {
  const isFullForm = formData.get("_settingsFormMode") === "full";
  const rawRegion = formData.get("paymentRegion");
  const paymentRegion =
    typeof rawRegion === "string" && rawRegion.trim().length > 0
      ? rawRegion.trim()
      : undefined;
  const confirmBookedServiceCurrencyChange = parseCheckboxFlag(
    formData,
    "confirmBookedServiceCurrencyChange",
  );

  const payload: Record<string, unknown> = {
    businessName: String(formData.get("businessName") ?? ""),
    timezone: String(formData.get("timezone") ?? "").trim(),
    ...(paymentRegion !== undefined ? { paymentRegion } : {}),
    slotIntervalMinutes: parseNumericField(formData.get("slotIntervalMinutes")),
    holdMinutes: parseNumericField(formData.get("holdMinutes")),
    ...(confirmBookedServiceCurrencyChange
      ? { confirmBookedServiceCurrencyChange: true }
      : {}),
  };

  if (isFullForm || formData.has("businessTagline")) {
    payload.businessTagline = String(formData.get("businessTagline") ?? "");
  }
  if (isFullForm || formData.has("contactEmail")) {
    payload.contactEmail = String(formData.get("contactEmail") ?? "");
  }
  if (isFullForm || formData.has("contactPhone")) {
    payload.contactPhone = String(formData.get("contactPhone") ?? "");
  }
  if (isFullForm || formData.has("studioLocationText")) {
    payload.studioLocationText = String(
      formData.get("studioLocationText") ?? "",
    );
  }
  if (isFullForm || formData.has("bookingBannerText")) {
    payload.bookingBannerText = String(formData.get("bookingBannerText") ?? "");
  }
  if (isFullForm || formData.has("studioClosed")) {
    payload.studioClosed = parseCheckboxFlag(formData, "studioClosed");
  }
  if (isFullForm || formData.has("studioClosureMessage")) {
    payload.studioClosureMessage = String(
      formData.get("studioClosureMessage") ?? "",
    );
  }
  if (isFullForm || formData.has("defaultClockFormat")) {
    const rawClock = String(formData.get("defaultClockFormat") ?? "").trim();
    if (rawClock.length > 0) {
      payload.defaultClockFormat = rawClock;
    }
  }
  if (isFullForm || formData.has("minBookingNoticeMinutes")) {
    payload.minBookingNoticeMinutes = parseNumericField(
      formData.get("minBookingNoticeMinutes"),
    );
  }
  if (isFullForm || formData.has("maxBookingHorizonDays")) {
    payload.maxBookingHorizonDays = parseNumericField(
      formData.get("maxBookingHorizonDays"),
    );
  }
  if (isFullForm || formData.has("showBookingInsights")) {
    payload.showBookingInsights = parseCheckboxFlag(
      formData,
      "showBookingInsights",
    );
  }
  if (isFullForm || formData.has("showVisitorTimezoneToggle")) {
    payload.showVisitorTimezoneToggle = parseCheckboxFlag(
      formData,
      "showVisitorTimezoneToggle",
    );
  }
  if (isFullForm || formData.has("emailRemindersEnabled")) {
    payload.emailRemindersEnabled = parseCheckboxFlag(
      formData,
      "emailRemindersEnabled",
    );
  }
  if (isFullForm || formData.has("whatsappRemindersEnabled")) {
    payload.whatsappRemindersEnabled = parseCheckboxFlag(
      formData,
      "whatsappRemindersEnabled",
    );
  }
  if (isFullForm || formData.has("cancellationPolicyText")) {
    payload.cancellationPolicyText = String(
      formData.get("cancellationPolicyText") ?? "",
    );
  }

  return onUpdateSettings(payload);
}

function describeSettingsSaved(data: SavedBusinessSettings): SuccessFeedback {
  const syncedNote =
    data.updatedServicesCount > 0
      ? `, updated ${data.updatedServicesCount} ${data.updatedServicesCount === 1 ? "service currency" : "service currencies"}`
      : "";
  const statusNote = data.studioClosed ? "paused" : "open";

  return {
    tone: "ok",
    message: `Saved settings for “${data.businessName}” (${statusNote}, ${data.timezone} · ${data.zoneLabel}, ${formatPaymentRegionLabel(data.paymentRegion)} payment region, ${data.slotIntervalMinutes}m grid, ${data.holdMinutes}m holds${syncedNote}).`,
  };
}

function describeMaintenanceSweeps(
  data: MaintenanceSweepExecution,
): SuccessFeedback {
  return {
    tone: "ok",
    message: `Sweeps complete — expired holds: ${data.expiredHolds}, reminders sent: ${data.remindersSent}, refunds settled: ${data.refundedCount}, stuck orders flagged: ${data.stuckPaymentsFlagged}.`,
  };
}

function ToggleRow({
  id,
  name,
  checked,
  onChange,
  title,
  badgeText,
  destructiveWhenChecked = false,
}: {
  id: string;
  name: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  title: string;
  badgeText: string;
  destructiveWhenChecked?: boolean;
}) {
  return (
    <label
      htmlFor={id}
      className={cn(
        "flex cursor-pointer items-center justify-between gap-3 rounded-xl border px-3.5 py-3 transition-colors",
        checked
          ? destructiveWhenChecked
            ? "border-destructive/45 bg-destructive/10"
            : "border-primary/40 bg-primary/10"
          : "border-border bg-background hover:bg-muted/55",
      )}
    >
      <span className="inline-flex items-center gap-2.5 text-sm font-medium text-foreground">
        <input
          id={id}
          name={name}
          type="checkbox"
          value="true"
          aria-label={title}
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          className={CHECKBOX_CLASS_NAME}
        />
        <span>{title}</span>
      </span>

      <Badge
        variant={
          checked
            ? destructiveWhenChecked
              ? "destructive"
              : "default"
            : "outline"
        }
        className="shrink-0 font-mono text-[10px]"
      >
        {badgeText}
      </Badge>
    </label>
  );
}

export function BusinessSettingsForm({
  values,
  bookedServiceImpact,
  timezones,
  onUpdateSettings,
}: {
  values: SettingsFormValues;
  bookedServiceImpact?: Record<PaymentRegion, BookedServiceRegionImpact>;
  timezones: readonly string[];
  onUpdateSettings: UpdateBusinessSettingsAction;
}) {
  const [outcome, submitAction, pending] = useActionState(
    (
      previous: OwnerActionOutcome<SavedBusinessSettings> | null,
      formData: FormData,
    ) => runUpdateBusinessSettingsForm(onUpdateSettings, previous, formData),
    null,
  );

  const initialTagline = values.businessTagline ?? "";
  const initialEmail = values.contactEmail ?? "";
  const initialPhone = values.contactPhone ?? "";
  const initialLocation = values.studioLocationText ?? "";
  const initialBanner = values.bookingBannerText ?? "";
  const initialClosed = values.studioClosed ?? false;
  const initialClosureMessage = values.studioClosureMessage ?? "";
  const initialClock: ClockFormat = values.defaultClockFormat ?? "24h";
  const initialHold = values.holdMinutes;
  const initialNotice =
    values.minBookingNoticeMinutes ?? DEFAULT_MIN_BOOKING_NOTICE_MINUTES;
  const initialHorizon =
    values.maxBookingHorizonDays ?? DEFAULT_MAX_BOOKING_HORIZON_DAYS;
  const initialInsights = values.showBookingInsights ?? true;
  const initialTzToggle = values.showVisitorTimezoneToggle ?? true;
  const initialEmailRem = values.emailRemindersEnabled ?? true;
  const initialWhatsappRem = values.whatsappRemindersEnabled ?? true;
  const initialPolicy = values.cancellationPolicyText ?? "";

  const [studioClosed, setStudioClosed] = useState(initialClosed);
  const [studioClosureMessage, setStudioClosureMessage] = useState(
    initialClosureMessage,
  );
  const [businessName, setBusinessName] = useState(values.businessName);
  const [businessTagline, setBusinessTagline] = useState(initialTagline);
  const [contactEmail, setContactEmail] = useState(initialEmail);
  const [contactPhone, setContactPhone] = useState(initialPhone);
  const [studioLocationText, setStudioLocationText] = useState(initialLocation);
  const [bookingBannerText, setBookingBannerText] = useState(initialBanner);
  const [timezoneSearch, setTimezoneSearch] = useState("");
  const [selectedTimezone, setSelectedTimezone] = useState(values.timezone);
  const [defaultClockFormat, setDefaultClockFormat] =
    useState<ClockFormat>(initialClock);
  const [slotIntervalMinutes, setSlotIntervalMinutes] = useState<string>(
    String(values.slotIntervalMinutes),
  );
  const [holdMinutes, setHoldMinutes] = useState<string>(String(initialHold));
  const [minNoticeMinutes, setMinNoticeMinutes] = useState<string>(
    String(initialNotice),
  );
  const [maxHorizonDays, setMaxHorizonDays] = useState<string>(
    String(initialHorizon),
  );
  const [selectedRegion, setSelectedRegion] = useState<PaymentRegion>(
    values.paymentRegion,
  );
  const [confirmChecked, setConfirmChecked] = useState(false);
  const [showBookingInsights, setShowBookingInsights] =
    useState(initialInsights);
  const [showVisitorTimezoneToggle, setShowVisitorTimezoneToggle] =
    useState(initialTzToggle);
  const [emailRemindersEnabled, setEmailRemindersEnabled] =
    useState(initialEmailRem);
  const [whatsappRemindersEnabled, setWhatsappRemindersEnabled] =
    useState(initialWhatsappRem);
  const [cancellationPolicyText, setCancellationPolicyText] =
    useState(initialPolicy);

  const issues = outcome?.status === "invalid" ? outcome.issues : null;
  const nameIssue = fieldIssueFor(issues, "businessName");
  const taglineIssue = fieldIssueFor(issues, "businessTagline");
  const emailIssue = fieldIssueFor(issues, "contactEmail");
  const phoneIssue = fieldIssueFor(issues, "contactPhone");
  const locationIssue = fieldIssueFor(issues, "studioLocationText");
  const bannerIssue = fieldIssueFor(issues, "bookingBannerText");
  const closureMessageIssue = fieldIssueFor(issues, "studioClosureMessage");
  const timezoneIssue = fieldIssueFor(issues, "timezone");
  const regionIssue = fieldIssueFor(issues, "paymentRegion");
  const clockIssue = fieldIssueFor(issues, "defaultClockFormat");
  const intervalIssue = fieldIssueFor(issues, "slotIntervalMinutes");
  const holdIssue = fieldIssueFor(issues, "holdMinutes");
  const noticeIssue = fieldIssueFor(issues, "minBookingNoticeMinutes");
  const horizonIssue = fieldIssueFor(issues, "maxBookingHorizonDays");
  const policyIssue = fieldIssueFor(issues, "cancellationPolicyText");

  const activeImpact = bookedServiceImpact?.[selectedRegion] ?? {
    count: 0,
    serviceNames: [],
  };
  const regionChanged = selectedRegion !== values.paymentRegion;
  const requiresBookedServicesConfirm = regionChanged && activeImpact.count > 0;
  const targetCurrencyLabel =
    selectedRegion === "india"
      ? INDIA_REGION_CURRENCY
      : WORLDWIDE_DEFAULT_CURRENCY;

  const filteredTimezones = timezoneSearch.trim()
    ? timezones.filter((zone) =>
        zone.toLowerCase().includes(timezoneSearch.trim().toLowerCase()),
      )
    : timezones;

  const effectiveTimezoneOptions = filteredTimezones.includes(selectedTimezone)
    ? filteredTimezones
    : [selectedTimezone, ...filteredTimezones];

  const isDirty =
    studioClosed !== initialClosed ||
    studioClosureMessage !== initialClosureMessage ||
    businessName !== values.businessName ||
    businessTagline !== initialTagline ||
    contactEmail !== initialEmail ||
    contactPhone !== initialPhone ||
    studioLocationText !== initialLocation ||
    bookingBannerText !== initialBanner ||
    selectedTimezone !== values.timezone ||
    defaultClockFormat !== initialClock ||
    slotIntervalMinutes !== String(values.slotIntervalMinutes) ||
    holdMinutes !== String(initialHold) ||
    minNoticeMinutes !== String(initialNotice) ||
    maxHorizonDays !== String(initialHorizon) ||
    selectedRegion !== values.paymentRegion ||
    showBookingInsights !== initialInsights ||
    showVisitorTimezoneToggle !== initialTzToggle ||
    emailRemindersEnabled !== initialEmailRem ||
    whatsappRemindersEnabled !== initialWhatsappRem ||
    cancellationPolicyText !== initialPolicy;

  function resetToSaved() {
    setStudioClosed(initialClosed);
    setStudioClosureMessage(initialClosureMessage);
    setBusinessName(values.businessName);
    setBusinessTagline(initialTagline);
    setContactEmail(initialEmail);
    setContactPhone(initialPhone);
    setStudioLocationText(initialLocation);
    setBookingBannerText(initialBanner);
    setTimezoneSearch("");
    setSelectedTimezone(values.timezone);
    setDefaultClockFormat(initialClock);
    setSlotIntervalMinutes(String(values.slotIntervalMinutes));
    setHoldMinutes(String(initialHold));
    setMinNoticeMinutes(String(initialNotice));
    setMaxHorizonDays(String(initialHorizon));
    setSelectedRegion(values.paymentRegion);
    setConfirmChecked(false);
    setShowBookingInsights(initialInsights);
    setShowVisitorTimezoneToggle(initialTzToggle);
    setEmailRemindersEnabled(initialEmailRem);
    setWhatsappRemindersEnabled(initialWhatsappRem);
    setCancellationPolicyText(initialPolicy);
  }

  return (
    <form
      action={submitAction}
      data-settings-form=""
      className="flex flex-col gap-6"
    >
      <input type="hidden" name="_settingsFormMode" value="full" />

      <ActionOutcomeBanner
        outcome={outcome}
        describeSuccess={describeSettingsSaved}
      />

      {/* Two-Section Quick Jump Bar */}
      <nav
        aria-label="Settings sections"
        data-settings-category-nav="true"
        className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-2 shadow-2xs"
      >
        <a
          href="#settings-required"
          className="inline-flex items-center gap-2 rounded-lg border border-primary/35 bg-primary/10 px-3 py-1.5 text-xs font-semibold text-foreground transition-colors hover:bg-primary/18 focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring"
        >
          <Sparkles aria-hidden="true" className="size-3.5 text-primary" />
          <span>1. Required settings</span>
          <Badge variant="secondary" className="font-mono text-[10px]">
            Quick start
          </Badge>
        </a>

        <a
          href="#settings-optional"
          className="inline-flex items-center gap-2 rounded-lg border border-transparent px-3 py-1.5 text-xs font-medium text-muted-foreground transition-colors hover:border-border hover:bg-muted hover:text-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring"
        >
          <SlidersHorizontal
            aria-hidden="true"
            className="size-3.5 text-muted-foreground"
          />
          <span>2. Optional settings</span>
        </a>
      </nav>

      {/* SECTION 1: REQUIRED SETTINGS (Quick-Start Essentials) */}
      <Card
        id="settings-required"
        data-settings-required="true"
        className="scroll-mt-24 border-primary/35 bg-card shadow-2xs"
      >
        <CardHeader className="border-b border-border pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-lg">
              <Sparkles aria-hidden="true" className="size-4 text-primary" />
              <h2>Required settings</h2>
            </CardTitle>
            <Badge variant="default" className="font-mono text-[10px]">
              5 essentials
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="grid gap-5 pt-5 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5 sm:col-span-2">
            <label
              htmlFor="settings-business-name"
              className="flex flex-col gap-1.5"
            >
              <span className="text-sm font-medium text-foreground">
                Business name
              </span>
              <Input
                id="settings-business-name"
                name="businessName"
                type="text"
                placeholder="Lumina Studio"
                value={businessName}
                onChange={(event) => setBusinessName(event.target.value)}
                aria-invalid={nameIssue !== null ? true : undefined}
                aria-describedby={
                  nameIssue !== null
                    ? "settings-business-name-error"
                    : undefined
                }
              />
            </label>
            {nameIssue ? (
              <p
                id="settings-business-name-error"
                className="text-xs font-medium text-destructive"
              >
                {nameIssue}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-2">
            <label
              htmlFor="settings-timezone"
              className="flex flex-col gap-1.5"
            >
              <span className="text-sm font-medium text-foreground">
                Business timezone
              </span>
              <select
                id="settings-timezone"
                name="timezone"
                value={selectedTimezone}
                onInput={(event) =>
                  setSelectedTimezone(event.currentTarget.value)
                }
                onBlur={(event) => setSelectedTimezone(event.target.value)}
                aria-invalid={timezoneIssue !== null ? true : undefined}
                aria-describedby={
                  timezoneIssue !== null ? "settings-timezone-error" : undefined
                }
                className={SELECT_CLASS_NAME}
              >
                {effectiveTimezoneOptions.map((zone) => (
                  <option key={zone} value={zone}>
                    {zone}
                  </option>
                ))}
              </select>
            </label>

            <label
              htmlFor="settings-timezone-filter"
              className="flex flex-col gap-1"
            >
              <span className="sr-only">Filter timezones</span>
              <Input
                id="settings-timezone-filter"
                type="search"
                placeholder="Filter timezones (e.g. Asia/Kolkata, London)"
                value={timezoneSearch}
                onChange={(event) => setTimezoneSearch(event.target.value)}
              />
            </label>

            {timezoneIssue ? (
              <p
                id="settings-timezone-error"
                className="text-xs font-medium text-destructive"
              >
                {timezoneIssue}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-2">
            <label
              htmlFor="settings-payment-region"
              className="flex flex-col gap-1.5"
            >
              <span className="text-sm font-medium text-foreground">
                Payment region
              </span>
              <select
                id="settings-payment-region"
                name="paymentRegion"
                value={selectedRegion}
                onInput={(event) => {
                  const next =
                    event.currentTarget.value === "india"
                      ? "india"
                      : "worldwide";
                  setSelectedRegion(next);
                  setConfirmChecked(false);
                }}
                onBlur={(event) => {
                  const next =
                    event.target.value === "india" ? "india" : "worldwide";
                  setSelectedRegion(next);
                }}
                aria-invalid={regionIssue !== null ? true : undefined}
                aria-describedby={
                  regionIssue !== null
                    ? "settings-payment-region-error"
                    : undefined
                }
                className={SELECT_CLASS_NAME}
              >
                <option value="india">India</option>
                <option value="worldwide">Worldwide</option>
              </select>
            </label>

            {requiresBookedServicesConfirm ? (
              <div
                role="alert"
                data-settings-region-confirm="true"
                className="flex flex-col gap-2 rounded-xl border border-destructive/45 bg-destructive/10 p-3 text-xs text-foreground"
              >
                <p className="inline-flex items-center gap-1.5 font-semibold text-destructive">
                  <AlertTriangle aria-hidden="true" className="size-3.5" />
                  <span>
                    {`${activeImpact.count} booked ${activeImpact.count === 1 ? "service" : "services"} will switch to ${targetCurrencyLabel}`}
                  </span>
                </p>
                <label
                  htmlFor="settings-confirm-booked-currency"
                  className="inline-flex cursor-pointer items-center gap-2 font-medium text-foreground"
                >
                  <input
                    id="settings-confirm-booked-currency"
                    name="confirmBookedServiceCurrencyChange"
                    type="checkbox"
                    value="true"
                    aria-label="Confirm booked service currency change"
                    checked={confirmChecked}
                    onChange={(event) =>
                      setConfirmChecked(event.target.checked)
                    }
                    className={CHECKBOX_CLASS_NAME}
                  />
                  <span>
                    Confirm currency change (
                    {activeImpact.serviceNames.join(", ")})
                  </span>
                </label>
              </div>
            ) : null}

            {regionIssue ? (
              <p
                id="settings-payment-region-error"
                className="text-xs font-medium text-destructive"
              >
                {regionIssue}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-2">
            <label
              htmlFor="settings-slot-interval"
              className="flex flex-col gap-1.5"
            >
              <span className="text-sm font-medium text-foreground">
                Slot interval (minutes)
              </span>
              <Input
                id="settings-slot-interval"
                name="slotIntervalMinutes"
                type="text"
                inputMode="numeric"
                value={slotIntervalMinutes}
                onChange={(event) => setSlotIntervalMinutes(event.target.value)}
                aria-invalid={intervalIssue !== null ? true : undefined}
                aria-describedby={
                  intervalIssue !== null
                    ? "settings-slot-interval-error"
                    : undefined
                }
              />
            </label>

            <div className="flex flex-wrap items-center gap-1.5">
              {SLOT_INTERVAL_PRESETS.map((mins) => (
                <Button
                  key={mins}
                  type="button"
                  size="xs"
                  variant={
                    slotIntervalMinutes === String(mins)
                      ? "secondary"
                      : "outline"
                  }
                  onClick={() => setSlotIntervalMinutes(String(mins))}
                >
                  {mins}m
                </Button>
              ))}
            </div>

            {intervalIssue ? (
              <p
                id="settings-slot-interval-error"
                className="text-xs font-medium text-destructive"
              >
                {intervalIssue}
              </p>
            ) : null}
          </div>

          <div className="flex flex-col gap-2">
            <label
              htmlFor="settings-hold-minutes"
              className="flex flex-col gap-1.5"
            >
              <span className="text-sm font-medium text-foreground">
                Reservation hold (minutes)
              </span>
              <Input
                id="settings-hold-minutes"
                name="holdMinutes"
                type="text"
                inputMode="numeric"
                value={holdMinutes}
                onChange={(event) => setHoldMinutes(event.target.value)}
                aria-invalid={holdIssue !== null ? true : undefined}
                aria-describedby={
                  holdIssue !== null ? "settings-hold-minutes-error" : undefined
                }
              />
            </label>

            <div className="flex flex-wrap items-center gap-1.5">
              {HOLD_MINUTES_PRESETS.map((mins) => (
                <Button
                  key={mins}
                  type="button"
                  size="xs"
                  variant={
                    holdMinutes === String(mins) ? "secondary" : "outline"
                  }
                  onClick={() => setHoldMinutes(String(mins))}
                >
                  {mins}m
                </Button>
              ))}
            </div>

            {holdIssue ? (
              <p
                id="settings-hold-minutes-error"
                className="text-xs font-medium text-destructive"
              >
                {holdIssue}
              </p>
            ) : null}
          </div>
        </CardContent>

        <CardFooter className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <CheckCircle2 aria-hidden="true" className="size-4 text-primary" />
            <span>Ready to accept bookings once saved</span>
          </div>

          <Button type="submit" size="lg" disabled={pending}>
            {pending ? "Saving…" : "Save settings"}
          </Button>
        </CardFooter>
      </Card>

      {/* SECTION 2: OPTIONAL SETTINGS */}
      <Card
        id="settings-optional"
        data-settings-optional="true"
        className="scroll-mt-24 border-border bg-card shadow-2xs"
      >
        <CardHeader className="border-b border-border pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle className="flex items-center gap-2 text-lg">
              <SlidersHorizontal
                aria-hidden="true"
                className="size-4 text-muted-foreground"
              />
              <h2>Optional settings</h2>
            </CardTitle>
            <Badge variant="outline" className="font-mono text-[10px]">
              Customizations
            </Badge>
          </div>
        </CardHeader>

        <CardContent className="flex flex-col gap-6 pt-5">
          {/* Studio Pause / Temporary Closure */}
          <div
            id="settings-studio-status"
            data-studio-closure-section="true"
            className="flex flex-col gap-3 rounded-xl border border-border bg-background p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-2 text-sm font-semibold text-foreground">
                {studioClosed ? (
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
                <span>Booking availability</span>
              </span>
              <Badge variant={studioClosed ? "destructive" : "secondary"}>
                {studioClosed ? "Paused" : "Open"}
              </Badge>
            </div>

            <ToggleRow
              id="settings-studio-closed"
              name="studioClosed"
              checked={studioClosed}
              onChange={setStudioClosed}
              title="Pause new public bookings"
              badgeText={studioClosed ? "Paused" : "Active"}
              destructiveWhenChecked
            />

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="settings-studio-closure-message"
                className="flex flex-col gap-1.5"
              >
                <span className="text-xs font-medium text-muted-foreground">
                  Pause banner message
                </span>
                <Input
                  id="settings-studio-closure-message"
                  name="studioClosureMessage"
                  type="text"
                  placeholder="Back open on Monday"
                  value={studioClosureMessage}
                  onChange={(event) =>
                    setStudioClosureMessage(event.target.value)
                  }
                  aria-invalid={closureMessageIssue !== null ? true : undefined}
                />
              </label>
              {closureMessageIssue ? (
                <p className="text-xs font-medium text-destructive">
                  {closureMessageIssue}
                </p>
              ) : null}
            </div>
          </div>

          {/* Public Profile & Policies */}
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="settings-business-tagline"
                className="flex flex-col gap-1.5"
              >
                <span className="text-sm font-medium text-foreground">
                  Tagline
                </span>
                <Input
                  id="settings-business-tagline"
                  name="businessTagline"
                  type="text"
                  placeholder="Private consultations & wellness"
                  value={businessTagline}
                  onChange={(event) => setBusinessTagline(event.target.value)}
                  aria-invalid={taglineIssue !== null ? true : undefined}
                />
              </label>
              {taglineIssue ? (
                <p className="text-xs font-medium text-destructive">
                  {taglineIssue}
                </p>
              ) : null}
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="settings-studio-location"
                className="flex flex-col gap-1.5"
              >
                <span className="text-sm font-medium text-foreground">
                  Location
                </span>
                <Input
                  id="settings-studio-location"
                  name="studioLocationText"
                  type="text"
                  placeholder="CG Road, Ahmedabad"
                  value={studioLocationText}
                  onChange={(event) =>
                    setStudioLocationText(event.target.value)
                  }
                  aria-invalid={locationIssue !== null ? true : undefined}
                />
              </label>
              {locationIssue ? (
                <p className="text-xs font-medium text-destructive">
                  {locationIssue}
                </p>
              ) : null}
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="settings-contact-email"
                className="flex flex-col gap-1.5"
              >
                <span className="text-sm font-medium text-foreground">
                  Public contact email
                </span>
                <Input
                  id="settings-contact-email"
                  name="contactEmail"
                  type="email"
                  placeholder="hello@example.com"
                  value={contactEmail}
                  onChange={(event) => setContactEmail(event.target.value)}
                  aria-invalid={emailIssue !== null ? true : undefined}
                />
              </label>
              {emailIssue ? (
                <p className="text-xs font-medium text-destructive">
                  {emailIssue}
                </p>
              ) : null}
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="settings-contact-phone"
                className="flex flex-col gap-1.5"
              >
                <span className="text-sm font-medium text-foreground">
                  Public contact phone
                </span>
                <Input
                  id="settings-contact-phone"
                  name="contactPhone"
                  type="tel"
                  placeholder="+919876543210"
                  value={contactPhone}
                  onChange={(event) => setContactPhone(event.target.value)}
                  aria-invalid={phoneIssue !== null ? true : undefined}
                />
              </label>
              {phoneIssue ? (
                <p className="text-xs font-medium text-destructive">
                  {phoneIssue}
                </p>
              ) : null}
            </div>

            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <label
                htmlFor="settings-booking-banner"
                className="flex flex-col gap-1.5"
              >
                <span className="text-sm font-medium text-foreground">
                  Booking page announcement banner
                </span>
                <Input
                  id="settings-booking-banner"
                  name="bookingBannerText"
                  type="text"
                  placeholder="Extended evening hours available this month"
                  value={bookingBannerText}
                  onChange={(event) => setBookingBannerText(event.target.value)}
                  aria-invalid={bannerIssue !== null ? true : undefined}
                />
              </label>
              {bannerIssue ? (
                <p className="text-xs font-medium text-destructive">
                  {bannerIssue}
                </p>
              ) : null}
            </div>

            <div className="flex flex-col gap-1.5 sm:col-span-2">
              <label
                htmlFor="settings-cancellation-policy"
                className="flex flex-col gap-1.5"
              >
                <span className="text-sm font-medium text-foreground">
                  Cancellation policy
                </span>
                <textarea
                  id="settings-cancellation-policy"
                  name="cancellationPolicyText"
                  aria-label="Cancellation policy"
                  placeholder="Free cancellation up to 24 hours before appointment"
                  value={cancellationPolicyText}
                  onChange={(event) =>
                    setCancellationPolicyText(event.target.value)
                  }
                  aria-invalid={policyIssue !== null ? true : undefined}
                  className={TEXTAREA_CLASS_NAME}
                />
              </label>
              {policyIssue ? (
                <p className="text-xs font-medium text-destructive">
                  {policyIssue}
                </p>
              ) : null}
            </div>
          </div>

          {/* Booking Window & Display */}
          <div className="grid gap-4 border-t border-border pt-5 sm:grid-cols-3">
            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="settings-clock-format"
                className="flex flex-col gap-1.5"
              >
                <span className="text-sm font-medium text-foreground">
                  Default clock format
                </span>
                <select
                  id="settings-clock-format"
                  name="defaultClockFormat"
                  value={defaultClockFormat}
                  onInput={(event) =>
                    setDefaultClockFormat(
                      event.currentTarget.value === "12h" ? "12h" : "24h",
                    )
                  }
                  onBlur={(event) =>
                    setDefaultClockFormat(
                      event.target.value === "12h" ? "12h" : "24h",
                    )
                  }
                  aria-invalid={clockIssue !== null ? true : undefined}
                  className={SELECT_CLASS_NAME}
                >
                  <option value="24h">24-hour (14:30)</option>
                  <option value="12h">12-hour (2:30 PM)</option>
                </select>
              </label>
              {clockIssue ? (
                <p className="text-xs font-medium text-destructive">
                  {clockIssue}
                </p>
              ) : null}
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="settings-min-notice"
                className="flex flex-col gap-1.5"
              >
                <span className="text-sm font-medium text-foreground">
                  Minimum advance notice (minutes)
                </span>
                <Input
                  id="settings-min-notice"
                  name="minBookingNoticeMinutes"
                  type="text"
                  inputMode="numeric"
                  value={minNoticeMinutes}
                  onChange={(event) => setMinNoticeMinutes(event.target.value)}
                  aria-invalid={noticeIssue !== null ? true : undefined}
                />
              </label>
              {noticeIssue ? (
                <p className="text-xs font-medium text-destructive">
                  {noticeIssue}
                </p>
              ) : null}
            </div>

            <div className="flex flex-col gap-1.5">
              <label
                htmlFor="settings-max-horizon"
                className="flex flex-col gap-1.5"
              >
                <span className="text-sm font-medium text-foreground">
                  Booking horizon (days)
                </span>
                <Input
                  id="settings-max-horizon"
                  name="maxBookingHorizonDays"
                  type="text"
                  inputMode="numeric"
                  value={maxHorizonDays}
                  onChange={(event) => setMaxHorizonDays(event.target.value)}
                  aria-invalid={horizonIssue !== null ? true : undefined}
                />
              </label>
              {horizonIssue ? (
                <p className="text-xs font-medium text-destructive">
                  {horizonIssue}
                </p>
              ) : null}
            </div>
          </div>

          {/* Toggles: Public Experience & Reminders */}
          <div className="grid gap-3 border-t border-border pt-5 sm:grid-cols-2">
            <ToggleRow
              id="settings-show-insights"
              name="showBookingInsights"
              checked={showBookingInsights}
              onChange={setShowBookingInsights}
              title="Show status calendar on booking page"
              badgeText={showBookingInsights ? "Shown" : "Hidden"}
            />

            <ToggleRow
              id="settings-visitor-tz"
              name="showVisitorTimezoneToggle"
              checked={showVisitorTimezoneToggle}
              onChange={setShowVisitorTimezoneToggle}
              title="Visitor timezone switcher"
              badgeText={showVisitorTimezoneToggle ? "Enabled" : "Disabled"}
            />

            <ToggleRow
              id="settings-email-reminders"
              name="emailRemindersEnabled"
              checked={emailRemindersEnabled}
              onChange={setEmailRemindersEnabled}
              title="Email appointment reminders"
              badgeText={emailRemindersEnabled ? "Active" : "Off"}
            />

            <ToggleRow
              id="settings-whatsapp-reminders"
              name="whatsappRemindersEnabled"
              checked={whatsappRemindersEnabled}
              onChange={setWhatsappRemindersEnabled}
              title="WhatsApp appointment reminders"
              badgeText={whatsappRemindersEnabled ? "Active" : "Off"}
            />
          </div>
        </CardContent>
      </Card>

      {/* Bottom Save Bar */}
      <div className="sticky bottom-3 z-10 flex flex-col gap-3 rounded-xl border border-border bg-card/95 px-4 py-3 shadow-md backdrop-blur-md sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-center gap-2 text-xs">
          {isDirty ? (
            <>
              <span
                aria-hidden="true"
                className="size-2 rounded-full bg-chart-4"
              />
              <span className="font-medium text-foreground">
                Unsaved changes
              </span>
            </>
          ) : (
            <>
              <CheckCircle2
                aria-hidden="true"
                className="size-4 text-primary"
              />
              <span className="text-muted-foreground">Saved</span>
            </>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          {isDirty ? (
            <Button
              type="button"
              variant="outline"
              size="default"
              onClick={resetToSaved}
              disabled={pending}
            >
              <RotateCcw aria-hidden="true" className="size-3.5" />
              <span>Reset</span>
            </Button>
          ) : null}

          <Button type="submit" size="lg" disabled={pending}>
            {pending ? "Saving settings…" : "Save business settings"}
          </Button>
        </div>
      </div>
    </form>
  );
}

export function MaintenanceSweepsForm({
  onRunMaintenanceSweeps,
}: {
  onRunMaintenanceSweeps: RunMaintenanceSweepsAction;
}) {
  const [outcome, submitAction, pending] = useActionState(
    () => onRunMaintenanceSweeps(),
    null,
  );

  return (
    <div className="flex flex-col gap-3">
      <ActionOutcomeBanner
        outcome={outcome}
        describeSuccess={describeMaintenanceSweeps}
      />

      <form action={submitAction} data-maintenance-sweeps-form="">
        <Button type="submit" variant="secondary" disabled={pending}>
          {pending ? "Running sweeps…" : "Run maintenance sweeps now"}
        </Button>
      </form>
    </div>
  );
}
