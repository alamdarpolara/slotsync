import { sql } from "drizzle-orm";
import {
  check,
  index,
  pgEnum,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

import { id, timestamps } from "./helpers";
import { services } from "./services";

export const bookingStatus = pgEnum("booking_status", [
  "pending",
  "confirmed",
  "expired",
  "cancelled",
]);
