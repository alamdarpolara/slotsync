import * as z from "zod";

import { localDateSchema } from "./availability";
import { issue, parseWith, type ValidationIssue } from "./result";
import { serviceIdSchema } from "./services";

export const BOOKING_STATUSES = [
  "pending",
  "confirmed",
  "expired",
  "cancelled",
] as const;

export const bookingStatusSchema = z.enum(BOOKING_STATUSES, {
  error: "Must be pending, confirmed, expired, or cancelled",
});
