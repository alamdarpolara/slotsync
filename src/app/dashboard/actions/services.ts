"use server";

import * as catalogue from "@/services/services";
import type { DeletedService, ServiceRow } from "@/services/services";
import {
  createServiceSchema,
  deleteServiceSchema,
  parseWith,
  toggleServiceActiveSchema,
  updateServiceSchema,
} from "@/validation";

import { asOwner } from "./guard";
import {
  invalid,
  ok,
  revalidateOwnerArea,
  type ActionOutcome,
} from "./outcome";

export async function createService(
  input: unknown,
): Promise<ActionOutcome<ServiceRow>> {
  return asOwner(async () => {
    const parsed = parseWith(createServiceSchema, input);

    if (!parsed.ok) {
      return invalid(parsed.issues);
    }

    const created = await catalogue.createService(parsed.data);

    if (!created.ok) {
      return invalid(created.issues);
    }

    revalidateOwnerArea();

    return ok(created.data);
  });
}

export async function updateService(
  input: unknown,
): Promise<ActionOutcome<ServiceRow>> {
  return asOwner(async () => {
    const parsed = parseWith(updateServiceSchema, input);

    if (!parsed.ok) {
      return invalid(parsed.issues);
    }

    const updated = await catalogue.updateService(parsed.data);

    if (!updated.ok) {
      return invalid(updated.issues);
    }

    revalidateOwnerArea();

    return ok(updated.data);
  });
}

// The caller states the flag it wants rather than asking for the opposite of what is stored, so
// setting it twice in a row leaves the service exactly where the second call put it.
export async function toggleServiceActive(
  input: unknown,
): Promise<ActionOutcome<ServiceRow>> {
  return asOwner(async () => {
    const parsed = parseWith(toggleServiceActiveSchema, input);

    if (!parsed.ok) {
      return invalid(parsed.issues);
    }

    const toggled = await catalogue.toggleServiceActive(parsed.data);

    if (!toggled.ok) {
      return invalid(toggled.issues);
    }

    revalidateOwnerArea();

    return ok(toggled.data);
  });
}

export async function deleteService(
  input: unknown,
): Promise<ActionOutcome<DeletedService>> {
  return asOwner(async () => {
    const parsed = parseWith(deleteServiceSchema, input);

    if (!parsed.ok) {
      return invalid(parsed.issues);
    }

    const deleted = await catalogue.deleteService(parsed.data);

    if (!deleted.ok) {
      return invalid(deleted.issues);
    }

    revalidateOwnerArea();

    return ok(deleted.data);
  });
}
