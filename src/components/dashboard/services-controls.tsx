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
