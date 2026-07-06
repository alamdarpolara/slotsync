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
