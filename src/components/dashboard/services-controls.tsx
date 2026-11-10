"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { WORLDWIDE_DEFAULT_CURRENCY } from "@/config/booking";
import { formatDuration } from "@/lib/format";
import type {
  DeletedService,
  OwnerServiceRow,
  ServiceRow,
} from "@/services/services";
import type { ValidationIssue } from "@/validation";

import {
  ActionOutcomeBanner,
  type OwnerActionOutcome,
  type SuccessFeedback,
} from "./action-feedback";

export type CreateServiceAction = (
  input: unknown,
) => Promise<OwnerActionOutcome<ServiceRow>>;

export type UpdateServiceAction = (
  input: unknown,
) => Promise<OwnerActionOutcome<ServiceRow>>;

export type ToggleServiceActiveAction = (
  input: unknown,
) => Promise<OwnerActionOutcome<ServiceRow>>;

export type DeleteServiceAction = (
  input: unknown,
) => Promise<OwnerActionOutcome<DeletedService>>;

function parseNumericField(value: FormDataEntryValue | null): number {
  const raw = typeof value === "string" ? value.trim() : "";

  if (raw.length === 0) {
    return Number.NaN;
  }

  return Number(raw);
}

export async function runCreateServiceForm(
  onCreateService: CreateServiceAction,
  _previous: OwnerActionOutcome<ServiceRow> | null,
  formData: FormData,
): Promise<OwnerActionOutcome<ServiceRow>> {
  const name = String(formData.get("name") ?? "");
  const descriptionRaw = String(formData.get("description") ?? "").trim();
  const durationMinutes = parseNumericField(formData.get("durationMinutes"));
  const bufferMinutes = parseNumericField(formData.get("bufferMinutes"));
  const price = parseNumericField(formData.get("price"));
  const currency = String(formData.get("currency") ?? "")
    .trim()
    .toUpperCase();
  const active = formData.get("active") !== null;

  return onCreateService({
    name,
    ...(descriptionRaw.length > 0 ? { description: descriptionRaw } : {}),
    durationMinutes,
    bufferMinutes,
    price,
    ...(currency.length > 0 ? { currency } : {}),
    active,
  });
}

export async function runUpdateServiceForm(
  onUpdateService: UpdateServiceAction,
  _previous: OwnerActionOutcome<ServiceRow> | null,
  formData: FormData,
): Promise<OwnerActionOutcome<ServiceRow>> {
  const id = String(formData.get("id") ?? "");
  const name = String(formData.get("name") ?? "");
  const description = String(formData.get("description") ?? "");
  const durationMinutes = parseNumericField(formData.get("durationMinutes"));
  const bufferMinutes = parseNumericField(formData.get("bufferMinutes"));
  const price = parseNumericField(formData.get("price"));
  const currency = String(formData.get("currency") ?? "")
    .trim()
    .toUpperCase();

  return onUpdateService({
    id,
    name,
    description,
    durationMinutes,
    bufferMinutes,
    price,
    currency,
  });
}

export async function runToggleServiceActiveForm(
  onToggleServiceActive: ToggleServiceActiveAction,
  _previous: OwnerActionOutcome<ServiceRow> | null,
  formData: FormData,
): Promise<OwnerActionOutcome<ServiceRow>> {
  const id = String(formData.get("id") ?? "");
  const active = String(formData.get("active") ?? "") === "true";

  return onToggleServiceActive({ id, active });
}

export async function runDeleteServiceForm(
  onDeleteService: DeleteServiceAction,
  _previous: OwnerActionOutcome<DeletedService> | null,
  formData: FormData,
): Promise<OwnerActionOutcome<DeletedService>> {
  const id = String(formData.get("id") ?? "");

  return onDeleteService({ id });
}

function fieldIssueFor(
  issues: ValidationIssue[] | null,
  fieldName: string,
): string | null {
  if (issues === null) {
    return null;
  }

  const matched = issues.find((issue) => issue.path === fieldName);

  return matched ? matched.message : null;
}

function describeCreateSuccess(row: ServiceRow): SuccessFeedback {
  return {
    tone: "ok",
    message: `Created service “${row.name}”.`,
  };
}

function describeUpdateSuccess(row: ServiceRow): SuccessFeedback {
  return {
    tone: "ok",
    message: `Saved changes to “${row.name}”.`,
  };
}

function describeToggleSuccess(row: ServiceRow): SuccessFeedback {
  return {
    tone: "ok",
    message: row.active
      ? `Activated “${row.name}” on the public booking page.`
      : `Retired “${row.name}” from the public booking page.`,
  };
}

function describeDeleteSuccess(): SuccessFeedback {
  return {
    tone: "ok",
    message: "Deleted unused service from the catalogue.",
  };
}

export function CreateServiceForm({
  slotIntervalMinutes,
  defaultCurrency = WORLDWIDE_DEFAULT_CURRENCY,
  onCreateService,
}: {
  slotIntervalMinutes: number;
  defaultCurrency?: string;
  onCreateService: CreateServiceAction;
}) {
  const [outcome, submitAction, pending] = useActionState(
    (previous: OwnerActionOutcome<ServiceRow> | null, formData: FormData) =>
      runCreateServiceForm(onCreateService, previous, formData),
    null,
  );

  const issues = outcome?.status === "invalid" ? outcome.issues : null;
  const nameIssue = fieldIssueFor(issues, "name");
  const durationIssue = fieldIssueFor(issues, "durationMinutes");
  const bufferIssue = fieldIssueFor(issues, "bufferMinutes");
  const priceIssue = fieldIssueFor(issues, "price");
  const currencyIssue = fieldIssueFor(issues, "currency");

  return (
    <form
      action={submitAction}
      data-create-service-form=""
      className="flex flex-col gap-4"
    >
      <ActionOutcomeBanner
        outcome={outcome}
        describeSuccess={describeCreateSuccess}
      />

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="create-service-name"
            className="flex flex-col gap-1.5"
          >
            <span className="text-sm font-medium text-foreground">
              Service name
            </span>
            <Input
              id="create-service-name"
              name="name"
              type="text"
              placeholder="Initial Consultation"
              aria-invalid={nameIssue !== null ? true : undefined}
              aria-describedby={
                nameIssue !== null ? "create-service-name-error" : undefined
              }
            />
          </label>
          {nameIssue !== null ? (
            <p
              id="create-service-name-error"
              className="text-xs text-destructive"
            >
              {nameIssue}
            </p>
          ) : null}
        </div>

        <label
          htmlFor="create-service-description"
          className="flex flex-col gap-1.5"
        >
          <span className="text-sm font-medium text-foreground">
            Description (optional)
          </span>
          <Input
            id="create-service-description"
            name="description"
            type="text"
            placeholder="One-on-one session details"
          />
        </label>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="create-service-duration"
            className="flex flex-col gap-1.5"
          >
            <span className="text-sm font-medium text-foreground">
              {`Duration in minutes (multiple of ${slotIntervalMinutes})`}
            </span>
            <Input
              id="create-service-duration"
              name="durationMinutes"
              type="text"
              inputMode="numeric"
              defaultValue={String(slotIntervalMinutes)}
              aria-invalid={durationIssue !== null ? true : undefined}
              aria-describedby={
                durationIssue !== null
                  ? "create-service-duration-error"
                  : undefined
              }
            />
          </label>
          {durationIssue !== null ? (
            <p
              id="create-service-duration-error"
              className="text-xs text-destructive"
            >
              {durationIssue}
            </p>
          ) : null}
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="create-service-buffer"
            className="flex flex-col gap-1.5"
          >
            <span className="text-sm font-medium text-foreground">
              Buffer after appointment (minutes)
            </span>
            <Input
              id="create-service-buffer"
              name="bufferMinutes"
              type="text"
              inputMode="numeric"
              defaultValue="0"
              aria-invalid={bufferIssue !== null ? true : undefined}
              aria-describedby={
                bufferIssue !== null ? "create-service-buffer-error" : undefined
              }
            />
          </label>
          {bufferIssue !== null ? (
            <p
              id="create-service-buffer-error"
              className="text-xs text-destructive"
            >
              {bufferIssue}
            </p>
          ) : null}
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="create-service-price"
            className="flex flex-col gap-1.5"
          >
            <span className="text-sm font-medium text-foreground">
              Price in minor units (integer)
            </span>
            <Input
              id="create-service-price"
              name="price"
              type="text"
              inputMode="numeric"
              placeholder="5000"
              aria-invalid={priceIssue !== null ? true : undefined}
              aria-describedby={
                priceIssue !== null ? "create-service-price-error" : undefined
              }
            />
          </label>
          {priceIssue !== null ? (
            <p
              id="create-service-price-error"
              className="text-xs text-destructive"
            >
              {priceIssue}
            </p>
          ) : null}
        </div>

        <div className="flex flex-col gap-1.5">
          <label
            htmlFor="create-service-currency"
            className="flex flex-col gap-1.5"
          >
            <span className="text-sm font-medium text-foreground">
              Currency code (3-letter ISO)
            </span>
            <Input
              id="create-service-currency"
              name="currency"
              type="text"
              defaultValue={defaultCurrency}
              placeholder={defaultCurrency}
              maxLength={3}
              aria-invalid={currencyIssue !== null ? true : undefined}
              aria-describedby={
                currencyIssue !== null
                  ? "create-service-currency-error"
                  : undefined
              }
            />
          </label>
          {currencyIssue !== null ? (
            <p
              id="create-service-currency-error"
              className="text-xs text-destructive"
            >
              {currencyIssue}
            </p>
          ) : null}
        </div>
      </div>

      <label
        htmlFor="create-service-active"
        className="inline-flex min-h-8 cursor-pointer items-center gap-2.5 text-sm font-medium text-foreground"
      >
        <input
          id="create-service-active"
          name="active"
          type="checkbox"
          defaultChecked
          aria-label="Offer new service on the public booking page immediately"
          className="size-4 rounded border border-input bg-background accent-primary outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring"
        />
        <span>Offer on the public booking page immediately</span>
      </label>

      <div>
        <Button type="submit" size="lg" disabled={pending}>
          {pending ? "Saving service…" : "Create service"}
        </Button>
      </div>
    </form>
  );
}

export function OwnerServiceCard({
  service,
  slotIntervalMinutes,
  onUpdateService,
  onToggleServiceActive,
  onDeleteService,
}: {
  service: OwnerServiceRow;
  slotIntervalMinutes: number | null;
  onUpdateService: UpdateServiceAction;
  onToggleServiceActive: ToggleServiceActiveAction;
  onDeleteService?: DeleteServiceAction;
}) {
  const [updateOutcome, submitUpdate, updatePending] = useActionState(
    (previous: OwnerActionOutcome<ServiceRow> | null, formData: FormData) =>
      runUpdateServiceForm(onUpdateService, previous, formData),
    null,
  );
  const [toggleOutcome, submitToggle, togglePending] = useActionState(
    (previous: OwnerActionOutcome<ServiceRow> | null, formData: FormData) =>
      runToggleServiceActiveForm(onToggleServiceActive, previous, formData),
    null,
  );
  const [deleteOutcome, submitDelete, deletePending] = useActionState(
    (
      previous: OwnerActionOutcome<DeletedService> | null,
      formData: FormData,
    ) =>
      onDeleteService
        ? runDeleteServiceForm(onDeleteService, previous, formData)
        : Promise.resolve({
            status: "denied",
          } as OwnerActionOutcome<DeletedService>),
    null,
  );

  const headingId = `service-heading-${service.id}`;
  const nameId = `service-${service.id}-name`;
  const descriptionId = `service-${service.id}-description`;
  const durationId = `service-${service.id}-duration`;
  const bufferId = `service-${service.id}-buffer`;
  const priceId = `service-${service.id}-price`;
  const currencyId = `service-${service.id}-currency`;

  const displayPrice = service.formattedPrice ?? service.storedPriceLabel;
  const canDelete = Boolean(onDeleteService && service.bookingCount === 0);

  return (
    <Card aria-labelledby={headingId} data-service-card={service.id}>
      <CardHeader>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
          <div className="flex flex-col gap-1.5">
            <div className="flex flex-wrap items-center gap-2">
              <CardTitle>
                <h3
                  id={headingId}
                  className="text-base font-medium text-foreground"
                >
                  {service.name}
                </h3>
              </CardTitle>
              <span className="inline-flex items-center rounded-md border border-border bg-secondary px-2 py-0.5 text-xs font-medium text-secondary-foreground">
                {service.active ? "Active" : "Retired"}
              </span>
              <span
                data-service-booking-count={String(service.bookingCount)}
                className="inline-flex items-center rounded-md border border-border bg-muted px-2 py-0.5 font-mono text-[11px] text-muted-foreground"
              >
                {`${service.bookingCount} ${service.bookingCount === 1 ? "booking" : "bookings"}`}
              </span>
              {!service.priceFormattable ? (
                <span className="inline-flex items-center rounded-md bg-destructive px-2 py-0.5 text-xs font-semibold text-destructive-foreground">
                  Unformattable currency
                </span>
              ) : null}
              {service.fitsGrid === false ? (
                <span className="inline-flex items-center rounded-md bg-destructive px-2 py-0.5 text-xs font-semibold text-destructive-foreground">
                  Off-grid duration
                </span>
              ) : null}
            </div>
            <CardDescription>
              {`${displayPrice} · ${formatDuration(service.durationMinutes)}${service.bufferMinutes > 0 ? ` + ${formatDuration(service.bufferMinutes)} buffer` : ""}`}
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <form action={submitToggle} data-toggle-service-form="">
              <input type="hidden" name="id" value={service.id} />
              <input
                type="hidden"
                name="active"
                value={service.active ? "false" : "true"}
              />
              <Button
                type="submit"
                variant="outline"
                size="sm"
                disabled={togglePending}
              >
                {togglePending
                  ? "Saving status…"
                  : service.active
                    ? "Retire service"
                    : "Activate service"}
              </Button>
            </form>

            {canDelete ? (
              <form action={submitDelete} data-delete-service-form="">
                <input type="hidden" name="id" value={service.id} />
                <Button
                  type="submit"
                  variant="ghost"
                  size="sm"
                  disabled={deletePending}
                  className="text-destructive hover:text-destructive"
                >
                  {deletePending ? "Deleting…" : "Delete"}
                </Button>
              </form>
            ) : null}
          </div>
        </div>
      </CardHeader>

      <CardContent className="flex flex-col gap-4">
        {!service.priceFormattable ? (
          <div
            role="alert"
            data-unformattable-price-banner="true"
            className="rounded-xl border border-destructive bg-card p-3 text-sm text-destructive"
          >
            {`Currency code “${service.currency}” (${service.storedPriceLabel}) cannot be formatted by Intl without a minor-unit exponent. Update this service to a recognised three-letter currency code so customers can see and pay a formatted price.`}
          </div>
        ) : null}

        {service.fitsGrid === false && slotIntervalMinutes !== null ? (
          <div
            role="alert"
            data-off-grid-duration-banner="true"
            className="rounded-xl border border-destructive bg-card p-3 text-sm text-destructive"
          >
            {`Duration of ${service.durationMinutes} minutes does not fit the ${slotIntervalMinutes}-minute booking grid. Update the duration to a multiple of ${slotIntervalMinutes} minutes so slots can be offered.`}
          </div>
        ) : null}

        <ActionOutcomeBanner
          outcome={toggleOutcome}
          describeSuccess={describeToggleSuccess}
        />
        <ActionOutcomeBanner
          outcome={updateOutcome}
          describeSuccess={describeUpdateSuccess}
        />
        <ActionOutcomeBanner
          outcome={deleteOutcome}
          describeSuccess={describeDeleteSuccess}
        />

        <form
          action={submitUpdate}
          data-update-service-form=""
          className="flex flex-col gap-4"
        >
          <input type="hidden" name="id" value={service.id} />

          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            <label htmlFor={nameId} className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">
                Name
              </span>
              <Input
                id={nameId}
                name="name"
                type="text"
                defaultValue={service.name}
              />
            </label>

            <label htmlFor={descriptionId} className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">
                Description
              </span>
              <Input
                id={descriptionId}
                name="description"
                type="text"
                defaultValue={service.description ?? ""}
              />
            </label>

            <label htmlFor={durationId} className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">
                Duration (minutes)
              </span>
              <Input
                id={durationId}
                name="durationMinutes"
                type="text"
                inputMode="numeric"
                defaultValue={String(service.durationMinutes)}
              />
            </label>

            <label htmlFor={bufferId} className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">
                Buffer (minutes)
              </span>
              <Input
                id={bufferId}
                name="bufferMinutes"
                type="text"
                inputMode="numeric"
                defaultValue={String(service.bufferMinutes)}
              />
            </label>

            <label htmlFor={priceId} className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">
                Price (minor units)
              </span>
              <Input
                id={priceId}
                name="price"
                type="text"
                inputMode="numeric"
                defaultValue={String(service.price)}
              />
            </label>

            <label htmlFor={currencyId} className="flex flex-col gap-1.5">
              <span className="text-xs font-medium text-muted-foreground">
                Currency (3-letter ISO)
              </span>
              <Input
                id={currencyId}
                name="currency"
                type="text"
                maxLength={3}
                defaultValue={service.currency}
              />
            </label>
          </div>

          <div>
            <Button
              type="submit"
              variant="secondary"
              size="sm"
              disabled={updatePending}
            >
              {updatePending ? "Saving changes…" : "Save changes"}
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
