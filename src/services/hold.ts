import { HOLD_MINUTES } from "@/config/booking";
import { env } from "@/config/env";
import { getDb } from "@/db";
import { DbConflictError } from "@/db/errors";
import { logger } from "@/lib/logger";
import {
  beginHoldInsert,
  cancelLiveHold,
  expireStaleHolds,
  getBookingStatus,
  findPendingHoldByToken,
  getHoldPageRow,
  insertHold,
  readWidestBufferMinutes,
  takeHoldLocks,
  undoHoldInsert,
  type BookingRow,
  type BookingStatus,
  type HoldPageRow,
} from "@/db/queries/bookings";
import { getService } from "@/db/queries/services";
import { addDays } from "@/lib/dates";
import { formatStoredPrice, isKnownCurrency } from "@/lib/format";
import type { BookNotice } from "@/lib/links";
import { shiftByMinutes } from "@/lib/ranges";
import {
  issue,
  rejected,
  success,
  type ValidationIssue,
  type ValidationResult,
  type HoldIdRead,
} from "@/validation";

import { readBusinessContext } from "./business";
import { readSlots, type SlotInconsistency } from "./slots";
import { utcToLocal, zoneLabelFor } from "./time";

// Which dates a hold has to lock, and why those.
//
// The exclusion constraint knows nothing about buffers, so two inserts that the constraint accepts
// can still leave a cleanup gap that the owner's own buffer rule forbids. The lock that closes that
// race is `pg_advisory_xact_lock` on one key per local date the candidate's buffer-widened window
// touches, taken in ascending order — ascending is what makes two multi-date holds unable to
// deadlock, so it is part of the contract rather than an accident of the enumeration.
//
// Why a date and not a service-plus-date: buffers are not per-service. `listBlockingBookings` has no
// service filter and widens each blocking row by its own service's buffer, so a hold on one service
// can take a slot on another, and two transactions holding different service keys would not wait for
// each other. A date key covers every contending pair.
//
// Why this is sufficient, in two inequalities. Let M be the widest buffer in the catalogue and `a` the
// buffer of an existing row A, and suppose a candidate B is refused because of A: the shipped rule is
// `B.start < A.end + a` and `A.start - a < B.end`, with `a <= M`. Then `A.end > B.start - a >=
// B.start - M` and `A.start < B.end + a <= B.end + M`, so A's own row overlaps B's widened window and
// the two share an instant t. t's local date is in B's key set by construction, and it is in A's key
// set because A's key set spans A's widened window, which contains A's row, which contains t. Both
// transactions ask for the same key and are serialised. Note what the argument does not need: the two
// transactions do not have to agree on M, so an owner editing a buffer mid-flight opens no hole.
//
// What it does need, and the only property this file is responsible for, is the containment in that
// last sentence — **a hold's key set covers every local date its own row touches**. Everything below
// is written so that containment cannot fail.

// Namespaced, so a later feature taking its own advisory locks cannot collide with a hold's. The
// hashing itself stays in SQL — `hashtextextended('slotsync-hold:2027-06-15', 0)` — because the key
// has to be the one PostgreSQL computes rather than a reimplementation of its hash function.
export const HOLD_LOCK_KEY_PREFIX = "slotsync-hold:";

// How many local dates one hold may lock. A legitimate hold needs very few: the slot had to fit
// inside one day's operating window to be offered at all, so the duration is bounded by a day, and
// the only unbounded term is the widest buffer in the catalogue. Eight keys covers a 24-hour service
// whose catalogue also holds a buffer of more than two days, which is already data an owner would
// notice, because `listBlockingBookings` widens its read by that same buffer.
//
// Past the cap the hold is **refused** rather than locked more cheaply. The obvious cheaper answer —
// one global key for an absurd window — does not work: a global key does not conflict with any date
// key, so a hold that took it would not be serialised against the ordinary holds inside its own
// window, which breaks the containment the two inequalities rest on and lets a buffer violation
// through. Refusing keeps the guarantee and costs nothing real, because the only way to reach the cap
// is catalogue data that makes the day read itself expensive long before it makes a hold.
export const MAX_HOLD_LOCK_KEYS = 8;

const TOO_WIDE_CODE = "lock_window_too_wide";
const TOO_WIDE_MESSAGE =
  "That slot cannot be held safely with the current buffer settings";

export type HoldLockInput = {
  // The business timezone, since the keys are the dates where the business is.
  timezone: string;
  // The candidate slot, half-open, exactly as the grid produced it.
  startsAt: Date;
  endsAt: Date;
  // max(services.buffer_minutes) over the catalogue — the same value listBlockingBookings widens by.
  widestBufferMinutes: number;
};

export function holdLockKey(date: string): string {
  return `${HOLD_LOCK_KEY_PREFIX}${date}`;
}

// The advisory keys one hold must take, in ascending order, or a typed refusal when the window is
// wider than the cap. Pure: no clock, no database, no randomness, so the two inequalities above can
// be checked against it directly.
export function holdLockKeys(input: HoldLockInput): ValidationResult<string[]> {
  const { timezone, startsAt, endsAt, widestBufferMinutes } = input;

  // Widened by the catalogue's widest buffer on both sides, the way the read widens its window: a
  // row that ends before this slot can still reach into it, and this slot reaches into what follows.
  const from = shiftByMinutes(startsAt, -widestBufferMinutes);
  const to = shiftByMinutes(endsAt, widestBufferMinutes);

  const first = utcToLocal(timezone, from).date;
  const last = utcToLocal(timezone, to).date;

  // Both ends are taken as dates the window touches, inclusive of `to`. A half-open window that ends
  // exactly on local midnight does not touch the next date, and covering it anyway costs one extra
  // key in that one case; under-covering would cost the containment the argument needs. Over-covering
  // is always sound, so the boundary is not reasoned about at all. ISO dates order lexicographically,
  // which is what the loop condition relies on.
  const dates: string[] = [];

  for (let date = first; date <= last; date = addDays(date, 1)) {
    dates.push(date);

    // Checked inside the loop, so an absurd window costs the cap's worth of iterations rather than
    // enumerating every date in it first.
    if (dates.length > MAX_HOLD_LOCK_KEYS) {
      return rejected(issue("", TOO_WIDE_CODE, TOO_WIDE_MESSAGE));
    }
  }

  return success(dates.map(holdLockKey));
}

// -----------------------------------------------------------------------------------------------
// The write path.
//
// One transaction, one clock read, and no way out except a typed result: the sweep, the locks, the
// grid re-read and the insert all answer to the same `now`, so a hold is either justified by the list
// the grid returned at that instant or it does not happen.
// -----------------------------------------------------------------------------------------------

// Assumed parsed rather than parsed here: the action that calls this validates the form with
// holdRequestSchema first, so a malformed value reaching this point is a bug and not a refusal.
export type HoldRequest = {
  serviceId: string;
  // The instant the customer asked for, as an instant rather than a wall clock: the grid produced it
  // and the form carried it back.
  startsAt: Date;
  // Issued per rendered slot form, so a double click replays the same one by construction.
  holdToken: string;
};
