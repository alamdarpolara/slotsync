import {
  OWNER_BOOKINGS_DEFAULT_RANGE_DAYS,
  OWNER_BOOKINGS_PAGE_SIZE,
} from "@/config/booking";
import { getDb } from "@/db";
import { DbConflictError } from "@/db/errors";
