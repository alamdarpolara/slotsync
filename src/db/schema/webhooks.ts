import { sql } from "drizzle-orm";
import {
  index,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from "drizzle-orm/pg-core";

import { bookings } from "./bookings";
import { id } from "./helpers";
import { paymentProvider } from "./payments";

