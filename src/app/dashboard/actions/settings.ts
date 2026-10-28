"use server";

import * as settings from "@/services/settings";
import type {
  MaintenanceSweepExecution,
  SavedBusinessSettings,
} from "@/services/settings";
import { parseWith, updateBusinessSettingsSchema } from "@/validation";

import { asOwner } from "./guard";
import {
  invalid,
  ok,
  revalidateOwnerArea,
  type ActionOutcome,
} from "./outcome";

export async function updateBusinessSettings(
  input: unknown,
): Promise<ActionOutcome<SavedBusinessSettings>> {
  return asOwner(async () => {
    const parsed = parseWith(updateBusinessSettingsSchema, input);

    if (!parsed.ok) {
      return invalid(parsed.issues);
    }

    const saved = await settings.saveBusinessSettings(parsed.data);

    if (!saved.ok) {
      return invalid(saved.issues);
    }

    revalidateOwnerArea();

    return ok(saved.data);
  });
}

export async function runOwnerMaintenanceSweeps(): Promise<
  ActionOutcome<MaintenanceSweepExecution>
> {
  return asOwner(async () => {
    const summary = await settings.triggerOwnerMaintenanceSweeps();
    revalidateOwnerArea();
    return ok(summary);
  });
}
