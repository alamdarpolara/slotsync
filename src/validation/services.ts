import * as z from "zod";

import { isKnownCurrency } from "@/lib/format";

export const serviceIdSchema = z.uuid({
  error: "Must be the identifier of an existing service",
});

// Money is an integer count of the smallest currency unit, so a float is rejected rather than
// rounded: 199.5 paise has no meaning and quietly losing the half is worse than refusing it.
const priceSchema = z
  .number()
  .int("Must be a whole number of minor units")
  .nonnegative({
    error: "Must not be negative",
  });

const durationSchema = z
  .number()
  .int("Must be a whole number of minutes")
  .positive("Must be longer than zero minutes");

const bufferSchema = z
  .number()
  .int("Must be a whole number of minutes")
  .nonnegative("Must not be negative");

// Three letters as the column stores them, and one Intl can describe. The second rule is what
// keeps the public page's bare-minor-units fallback out of reach of the owner's own forms: a code
// that is well formed but unknown has no exponent, so the price beside it could only be shown as
// the stored integer. The catalogue is Intl's rather than a list maintained here, so a code that
// becomes formattable is accepted the day the runtime learns it.
const currencySchema = z
  .string()
  .regex(/^[A-Z]{3}$/, "Must be a three-letter currency code such as INR")
  .refine(isKnownCurrency, {
    error: "Must be a recognised currency code, such as INR",
  });

const nameSchema = z
  .string()
  .trim()
  .min(1, "Must have a name")
  .max(120, "Must be 120 characters or fewer");

const descriptionSchema = z
  .string()
  .trim()
  .max(600, "Must be 600 characters or fewer");

export const createServiceSchema = z.object({
  name: nameSchema,
  description: descriptionSchema.optional(),
  durationMinutes: durationSchema,
  bufferMinutes: bufferSchema,
  price: priceSchema,
  currency: currencySchema.optional(),
  active: z.boolean(),
});

// Partial keeps each field's own rules, so an update cannot smuggle in a negative price.
export const updateServiceSchema = z
  .object({
    id: serviceIdSchema,
    name: nameSchema,
    description: descriptionSchema.optional(),
    durationMinutes: durationSchema,
    bufferMinutes: bufferSchema,
    price: priceSchema,
    currency: currencySchema,
    active: z.boolean(),
  })
  .partial()
  .refine((patch) => patch.id !== undefined, {
    message: "Must say which service to update",
    path: ["id"],
  })
  .refine(
    (patch) => Object.keys(patch).some((key) => key !== "id"),
    "Must change at least one field",
  );

export const toggleServiceActiveSchema = z.object({
  id: serviceIdSchema,
  active: z.boolean(),
});

export const deleteServiceSchema = z.object({
  id: serviceIdSchema,
});

export type DeleteServiceInput = z.infer<typeof deleteServiceSchema>;

// The interval comes from business_settings, which this layer never reads, so it is passed in.
function durationFitsTheGrid(intervalMinutes: number) {
  return {
    message: `Must be a whole number of ${intervalMinutes}-minute slots`,
    path: ["durationMinutes"],
  };
}

// A duration that is not a whole number of intervals leaves a remainder no booking can ever fill.
export function createServiceSchemaForInterval(intervalMinutes: number) {
  return createServiceSchema.refine(
    (service) => service.durationMinutes % intervalMinutes === 0,
    durationFitsTheGrid(intervalMinutes),
  );
}

// A patch that leaves the duration alone has nothing to check; the stored value already fitted.
export function updateServiceSchemaForInterval(intervalMinutes: number) {
  return updateServiceSchema.refine(
    (patch) =>
      patch.durationMinutes === undefined ||
      patch.durationMinutes % intervalMinutes === 0,
    durationFitsTheGrid(intervalMinutes),
  );
}
