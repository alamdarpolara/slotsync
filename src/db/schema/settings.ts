import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  integer,
  pgEnum,
  pgTable,
  text,
} from "drizzle-orm/pg-core";

import { timestamps } from "./helpers";

export const paymentRegion = pgEnum("payment_region", ["india", "worldwide"]);

