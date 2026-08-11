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

export type HoldOptions = {
  now?: Date;
  onInconsistency?: (finding: SlotInconsistency) => void;
};

// Why a hold did not happen. The first six are the ones a customer may be told about, taken from the
// URL's own vocabulary rather than written out a second time here: each has a sentence waiting for it
// in state-copy.ts, and a name that existed only in this file could drift from the copy written for
// it. The seventh is about the catalogue rather than the request, so it is logged and never shown —
// refusing is sound because a refused hold writes no row, and locking less is not, as
// MAX_HOLD_LOCK_KEYS above explains. That one extra member is the whole difference between the two
// unions, which is what lets the action narrow a refusal to a notice by excluding it.
export type HoldRefusal = BookNotice | "lock_window_too_wide";

// What a hold is, as the row records it. Deliberately lean: the hold page reads the row again when it
// renders, because a page has to describe the moment it was asked about and not the moment the hold
// was made.
export type HeldSlot = {
  id: string;
  serviceId: string;
  startsAt: Date;
  endsAt: Date;
  holdExpiresAt: Date;
};

export type HoldResult =
  | { status: "held"; hold: HeldSlot }
  | { status: "refused"; reason: HoldRefusal }
  // Not a refusal: the business is not configured, or the request could not be read at all.
  | { status: "invalid"; issues: ValidationIssue[] };

const refused = (reason: HoldRefusal): HoldResult => ({
  status: "refused",
  reason,
});

const invalid = (issues: ValidationIssue[]): HoldResult => ({
  status: "invalid",
  issues,
});

// bookings_hold_invariant guarantees a pending row carries an expiry, so a row without one is a fault
// rather than a hold — and a fault is the one thing this function is allowed to throw.
function held(row: BookingRow): HoldResult {
  if (row.holdExpiresAt === null) {
    throw new Error(
      `The database returned a pending booking with no hold expiry: ${row.id}`,
    );
  }

  return {
    status: "held",
    hold: {
      id: row.id,
      serviceId: row.serviceId,
      startsAt: row.startsAt,
      endsAt: row.endsAt,
      holdExpiresAt: row.holdExpiresAt,
    },
  };
}

// Is this the hold the token already made, or a different one wearing the same token?
const sameHold = (row: BookingRow, input: HoldRequest): boolean =>
  row.serviceId === input.serviceId &&
  row.startsAt.getTime() === input.startsAt.getTime();

export async function holdSlot(
  input: HoldRequest,
  options: HoldOptions = {},
): Promise<HoldResult> {
  // One read of the clock for the whole decision. The sweep, the grid and the expiry all answer to it,
  // so a caller that pins `now` gets a repeatable decision and the suite can hold this to an instant.
  const now = options.now ?? new Date();

  return getDb().transaction(async (executor) => {
    // The sweep first, in the transaction that owns the work that follows. Everything below therefore
    // describes this instant: a hold that lapsed a moment ago is already `expired`, its slot is back
    // on offer, and its token is free again.
    await expireStaleHolds(now, executor);

    // A replay is answered before anything else is decided, because the customer's own hold blocks the
    // slot it holds: left until after the grid read, a double click would be told the slot it is
    // already holding is no longer available.
    const replay = await findPendingHoldByToken(input.holdToken, executor);

    if (replay) {
      return sameHold(replay, input)
        ? held(replay)
        : refused("hold_already_exists");
    }

    const context = await readBusinessContext(executor);

    if (!context.ok) {
      return invalid(context.issues);
    }

    const { timezone } = context.settings;

    // Read off the row, not inferred from the grid: readSlots answers an inactive service with a quiet
    // empty day, so inferring would report a retired service as a fully booked one.
    const service = await getService(input.serviceId, executor);

    if (!service) {
      return refused("unknown_service");
    }

    if (!service.active) {
      return refused("service_inactive");
    }

    // A price that cannot be shown cannot be held, so the customer is never handed a slot whose price
    // the hold page would have to render as unavailable.
    if (!isKnownCurrency(service.currency)) {
      return refused("price_unavailable");
    }

    // Locked before the grid is read, so nothing can move between the read that justifies this hold
    // and the insert that makes it.
    const widestBufferMinutes = await readWidestBufferMinutes(executor);
    const keys = holdLockKeys({
      timezone,
      startsAt: input.startsAt,
      endsAt: shiftByMinutes(input.startsAt, service.durationMinutes),
      widestBufferMinutes,
    });

    if (!keys.ok) {
      return refused("lock_window_too_wide");
    }

    await takeHoldLocks(keys.data, executor);

    // Re-validated against the list the grid returns, with the same `now`, the same settings row and
    // the same transaction. The client's copy of the grid is not evidence: a start that is not in this
    // list is refused whatever the browser sent, which is what makes a tampered form field inert.
    const read = await readSlots(
      {
        serviceId: input.serviceId,
        date: utcToLocal(timezone, input.startsAt).date,
      },
      { now, context, executor, onInconsistency: options.onInconsistency },
    );

    if (!read.ok) {
      return invalid(read.issues);
    }

    const offered = read.data.slots.find(
      (slot) => slot.startsAt.getTime() === input.startsAt.getTime(),
    );

    if (offered === undefined) {
      // Distinguished from shipped output alone, so no grid rule is re-derived here: a day with nothing
      // left means somebody took the last of it, and any other empty means this start was never on
      // offer. The customer is told the same sentence either way; the split is for the log.
      return refused(
        read.data.empty === "fully_booked" ? "just_taken" : "slot_not_offered",
      );
    }

    await beginHoldInsert(executor);

    try {
      return held(
        await insertHold(
          {
            serviceId: input.serviceId,
            // The slot the grid offered rather than the instant the client asked for, so the row
            // cannot disagree with the list that justified it.
            startsAt: offered.startsAt,
            endsAt: offered.endsAt,
            holdExpiresAt: shiftByMinutes(
              now,
              context.settings.holdMinutes ?? HOLD_MINUTES,
            ),
            holdToken: input.holdToken,
          },
          executor,
        ),
      );
    } catch (error) {
      await undoHoldInsert(executor);

      if (error instanceof DbConflictError) {
        // Race 1: the grid offered it, and the exclusion constraint says somebody got there first.
        if (error.constraint === "bookings_no_overlap") {
          return refused("just_taken");
        }

        // Race 2's cousin: the same token reached the insert twice at once, so one of them won after
        // this transaction had already checked. The winner's row decides the answer.
        if (error.constraint === "bookings_hold_token_live_unique") {
          const winner = await findPendingHoldByToken(
            input.holdToken,
            executor,
          );

          if (winner && sameHold(winner, input)) {
            return held(winner);
          }

          // Returning the earlier hold here would tell a customer they hold 14:00 when the database
          // says 13:00, which is the one dishonest answer available.
          return refused("hold_already_exists");
        }
      }

      // Anything else is a fault, and a fault is not a refusal.
      throw error;
    }
  });
}

// -----------------------------------------------------------------------------------------------
// The read path: one hold, described at the instant it is asked about.
//
// A page has to say what is true when it is read rather than what was true when the hold was made,
// so this decides the hold's state from the row and one clock read and renders nothing that depends
// on a sweep having happened to run first. It writes nothing: keeping a page that only describes one
// hold free of writes is what lets it be read as often as a visitor reloads it.
// -----------------------------------------------------------------------------------------------

// The states a hold address can answer with. "live" is the hold running; "lapsed" is the ten minutes
// having gone by, whether or not anything has swept the row yet; "released" is somebody having let it
// go; "booked" is the row having become a booking, which nothing in this feature does but the status
// enum admits and a total function has to answer honestly rather than fold into one of the others.
export type HoldPageState =
  "unknown" | "not_configured" | "live" | "lapsed" | "released" | "booked";

// The row's half of the decision, narrowed so the impossible cannot be expressed: a pending row
// carries an expiry and no other status does, which is bookings_hold_invariant as a type. Building
// this is where a row that breaks the invariant is refused, so the decision below never has to
// imagine one.
export type HoldRowFacts =
  | { status: "pending"; holdExpiresAt: Date }
  | { status: Exclude<BookingStatus, "pending">; holdExpiresAt: null };

// Everything the decision needs and nothing it could read, so it stays a pure function.
export type HoldFacts = {
  // A settings row exists and its timezone is one Intl recognises: without one there is no wall
  // clock to describe a hold in, and a time with no zone is not an answer a visitor can act on.
  configured: boolean;
  // The row the address matched, or nothing at all.
  row: HoldRowFacts | null;
  // The same instant the read used, so the state and the expiry describe one moment.
  now: Date;
};

export function decideHoldState(facts: HoldFacts): HoldPageState {
  // A link to nothing is answered before the business is, which is the opposite order to
  // decidePageState. There the configuration comes first, because a page that cannot show a single
  // time says so before it comments on a URL; here the URL is the only input, and when it names no
  // row there is no hold left to describe in any timezone, so the route's own not-found is the more
  // useful answer than "not set up yet".
  if (facts.row === null) {
    return "unknown";
  }

  if (!facts.configured) {
    return "not_configured";
  }

  switch (facts.row.status) {
    // Compared with the same boundary the sweep uses — expireStaleHolds expires a row whose expiry is
    // at or before `now` — so the page and the sweep cannot disagree about the instant between them:
    // at exactly the expiry the sweep takes the row and the page says it has ended. Strictly after
    // is the only "still held".
    case "pending":
      return facts.row.holdExpiresAt.getTime() > facts.now.getTime()
        ? "live"
        : "lapsed";

    // Swept. The same answer as a pending row whose time has gone by, and deliberately so: which of
    // the two a visitor gets depends on whether anything read the day in between, which is an
    // implementation detail rather than a different fact about their hold.
    case "expired":
      return "lapsed";

    case "cancelled":
      return "released";

    // Nothing in this feature confirms a booking, so this is Feature 8's row rather than one this
    // page can produce today. Answered rather than defaulted: a confirmed row is not a hold that
    // ended, and calling it one would be the only false sentence available.
    case "confirmed":
      return "booked";
  }
}

// bookings_hold_invariant ties a pending row to an expiry, so a pending row without one is a fault
// rather than a hold — the same fault held() refuses on the write path, answered the same way here so
// the two paths cannot disagree about what the database is allowed to say.
function rowFactsOf(row: HoldPageRow): HoldRowFacts {
  if (row.status === "pending") {
    if (row.holdExpiresAt === null) {
      throw new Error(
        `The database returned a pending booking with no hold expiry: ${row.id}`,
      );
    }

    return { status: "pending", holdExpiresAt: row.holdExpiresAt };
  }

  // Every other status must have cleared the column, so the stored value is not merely unused here
  // but impossible; null is written rather than passed through so no stale instant can reach a page.
  return { status: row.status, holdExpiresAt: null };
}

// What the page shows about the time itself. No token, no buffer and nothing else the row carries
// about the hour: getHoldPageRow's selection is the whole of it, so a hold address exposes what the
// picker already showed everybody plus the fact that this time was kept. The visitor's own three
// details ride beside this rather than inside it — see RenderedHold.customer — because they are about
// the person paying and not about the time being held.
export type HeldTime = {
  serviceId: string;
  serviceName: string;
  durationMinutes: number;
  // Stored minor units and the code beside them, formatted by the component the way the picker does,
  // so a price that cannot be shown is answered with the page's own sentence rather than an integer.
  price: number;
  currency: string;
  startsAt: Date;
  endsAt: Date;
};

// What a browser needs in order to open a checkout, and the whole of what this page hands one.
//
// Present only for a hold whose payment is still openable, and null for every other hold — including
// one whose order was placed with a provider that hosts its own checkout, because that browser was sent
// to the provider's address and never came here looking for a script. The five values are the ones the
// provider's own constructor asks for, read from the row rather than assembled from the request: the
// amount and the currency come from the payment the order was placed for, so what a customer is charged
// is what the ledger holds and not what a form carried.
//
// `keyId` is a public value — it is what a browser presents to identify the merchant — and it arrives as
// a prop rather than as a `NEXT_PUBLIC_` variable for the reason `src/config/payments.ts` gives: a
// prefixed variable is copied into the client build whether or not anything reads it, and the pay step is
// server-rendered, so there is no bundle that needs it inlined.
export type InPageCheckout = {
  provider: "razorpay";
  keyId: string;
  orderId: string;
  amount: number;
  currency: string;
};

export type HostedCheckout = {
  provider: "hosted";
  orderId: string;
};

export type Checkout = InPageCheckout | HostedCheckout;

// The page's answer when there is a hold to describe.
export type RenderedHold = {
  state: "live" | "lapsed" | "released" | "booked";
  business: { name: string; timezone: string };
  hold: HeldTime;
  // The local date the slot starts on, and how the zone reads on that date: the same pair the
  // navigator shows, so a hold and the day it came from cannot name the zone differently.
  date: string;
  zoneLabel: string;
  // The one instant this page names, and the only sentence that carries a clock: when the hold ends,
  // while it is still running. Null for every other state, which is a decision rather than a missing
  // value — a row still pending past its expiry has an instant stored, and naming it would make the
  // page say something different depending on whether a sweep had happened to run first. The visitor
  // gets one sentence for "this hold has ended" whichever of the two rows they land on.
  heldUntil: Date | null;
  // The three details this visitor typed, exactly as the row stores them, or null when the row holds
  // none — which is every hold that has not reached a payment. Read for one purpose: the pay step
  // shows them back rather than asking for them twice, so a customer sent back to a hold whose order
  // was already claimed sees what they wrote and not three empty fields. They are that visitor's own
  // values arriving at the address they were sent to, which is the same capability that already
  // exposed the time; nothing here is another customer's, because a hold row holds one submission.
  customer: { name: string; email: string; phone: string } | null;
  // The checkout a browser can open for this hold, or null when there is none to open. Read for one
  // purpose: the pay control renders from it and from nothing else, so a control on the page always has
  // an order behind it and an order behind it is always one this row still calls openable.
  checkout: Checkout | null;
};

export type HoldPage =
  { state: "unknown" } | { state: "not_configured" } | RenderedHold;

// A price the formatter cannot divide is reported here rather than by the formatter, once per read,
// for the reason Prompt 1 settled: the stored integer belongs where a person can act on it, and a
// customer gets the page's sentence instead. Reachable at all only because the owner can change a
// service's currency after the hold was made — holdSlot refuses a price it cannot show.
export type UnformattableHoldPrice = {
  holdId: string;
  code: string;
  storedPrice: string;
};

export type HoldPageOptions = {
  // One clock read for the whole page, so the state and the expiry describe one moment.
  now?: Date;
  onUnformattablePrice?: (finding: UnformattableHoldPrice) => void;
};

function warnUnformattableHoldPrice(finding: UnformattableHoldPrice): void {
  logger.warn("hold.unformattable_price", {
    holdId: finding.holdId,
    code: finding.code,
    message: `Cannot show a price for hold ${finding.holdId}: no exponent is known for ${finding.code}. Stored as ${finding.storedPrice}.`,
  });
}

export async function readHoldPage(
  id: HoldIdRead,
  options: HoldPageOptions = {},
): Promise<HoldPage> {
  const now = options.now ?? new Date();

  // An address that is not an identifier matches no row and cannot, so it is answered without
  // spending a statement to discover that — and without handing PostgreSQL text it would have to
  // fail to cast to a uuid, which would turn a bad link into a fault.
  if (id.status !== "usable") {
    return { state: "unknown" };
  }

  const row = await getHoldPageRow(id.id);

  if (!row) {
    return { state: "unknown" };
  }

  // Read after the row, so a link to nothing costs one statement rather than two. There is no hold to
  // describe in a timezone, so the settings row would have been read for nothing.
  const context = await readBusinessContext();

  // Narrowed once, here: bookings_hold_invariant ties a pending row to an expiry, and the row is
  // refused rather than passed on if it breaks it, so everything below works from a shape the
  // database cannot contradict.
  const facts = rowFactsOf(row);

  const state = decideHoldState({
    configured: context.ok,
    row: facts,
    now,
  });

  // Written out rather than returned as `state`, so the union narrows to the member each answer is:
  // a HoldPageState is six names wide and the page's answer is two of them here and one of the four
  // below.
  if (state === "unknown") {
    return { state: "unknown" };
  }

  // The row exists, so decideHoldState answered not_configured exactly when the context did — and
  // this is the check that narrows the context for the wall clock below.
  if (!context.ok) {
    return { state: "not_configured" };
  }

  const { businessName, timezone } = context.settings;

  if (!isKnownCurrency(row.currency)) {
    (options.onUnformattablePrice ?? warnUnformattableHoldPrice)({
      holdId: row.id,
      code: row.currency,
      storedPrice: formatStoredPrice(row.price, row.currency),
    });
  }

  // The slot's own local date, from the same timezone the wall clock below is rendered in.
  const date = utcToLocal(timezone, row.startsAt).date;

  // Taken from the row's status rather than from the state, because the two conditions are the same
  // condition — decideHoldState answers "live" only for a pending row, and only a pending row has an
  // end to name — and this is the one the compiler can see. Written this way, the value the sentence
  // renders and the comparison that decided the state are the same instant.
  const heldUntil =
    state === "live" && facts.status === "pending" ? facts.holdExpiresAt : null;

  return {
    state,
    business: { name: businessName, timezone },
    hold: {
      serviceId: row.serviceId,
      serviceName: row.serviceName,
      durationMinutes: row.durationMinutes,
      price: row.price,
      currency: row.currency,
      startsAt: row.startsAt,
      endsAt: row.endsAt,
    },
    date,
    zoneLabel: zoneLabelFor(timezone, date),
    heldUntil,
    customer: customerOf(row),
    checkout: checkoutOf(row),
  };
}

// The checkout this hold can open, or null. Four conditions, each of which is a reason a control would
// have nothing to do:
//
// - the row has a payment at all, which most holds never get;
// - that payment is still `created`, because a captured one is a payment that has already happened and a
//   control offering to open it again would be offering to take a second one;
// - it has an order reference, which is what a provider's checkout is opened against — a claim that
//   committed before the provider answered has no reference yet, and there is nothing to open;
// - and the provider is one whose checkout runs in the customer's browser. Stripe hosts its own page and
//   the action sent that browser to it, so a Stripe row arriving here is a row whose customer came back,
//   and the honest answer is no control rather than a button for a window that does not exist.
//
// The key id is read last and from the environment rather than the row, because it is a deployment fact
// and not a fact about this hold. A row can only exist if the provider was constructible when it was
// placed, so an absent variable here means the deployment changed underneath a live order — and the
// answer is still no control, since a constructor handed `undefined` would open nothing and say nothing
// about why.
function checkoutOf(row: HoldPageRow): Checkout | null {
  const {
    paymentProvider,
    paymentStatus,
    paymentOrderId,
    paymentAmount,
    paymentCurrency,
  } = row;

  if (
    paymentProvider === null ||
    paymentStatus !== "created" ||
    paymentOrderId === null ||
    paymentAmount === null ||
    paymentCurrency === null
  ) {
    return null;
  }

  if (paymentProvider !== "razorpay") {
    return {
      provider: "hosted",
      orderId: paymentOrderId,
    };
  }

  const keyId = env.RAZORPAY_KEY_ID;

  if (keyId === undefined || keyId.length === 0) {
    return null;
  }

  return {
    provider: paymentProvider,
    keyId,
    orderId: paymentOrderId,
    amount: paymentAmount,
    currency: paymentCurrency,
  };
}

// All three or none. The write path stores the details in one statement and
// bookings_confirmed_has_customer refuses a confirmed row missing any of them, so a row holding one or
// two is not a row this application can produce. Answering null for one is the honest reading of a row
// that is not a submission — there is nothing to show back — rather than a form half filled in from
// columns that half happened to be written.
function customerOf(
  row: HoldPageRow,
): { name: string; email: string; phone: string } | null {
  const { customerName, customerEmail, customerPhone } = row;

  if (
    customerName === null ||
    customerEmail === null ||
    customerPhone === null
  ) {
    return null;
  }

  return { name: customerName, email: customerEmail, phone: customerPhone };
}

// -----------------------------------------------------------------------------------------------
// The write path's other half: letting a hold go.
//
// A release frees a slot rather than contending for one, so it takes no advisory lock, opens no
// transaction and reads no settings row: there is no grid to re-read, no window to lock and no wall
// clock to render. What it does need is the same boundary the sweep and the hold page use, so that
// whether a sweep has run stays invisible from here too.
// -----------------------------------------------------------------------------------------------

// What a release came to. "released" is the row this call changed; "already_ended" carries the state
// the hold page renders for a row that was already past being held, so the visitor is sent to the page
// that can say which; "unknown" is an identifier that names no row, which is the route's not-found
// rather than a sentence.
export type ReleaseResult =
  | { status: "released"; holdId: string }
  | { status: "already_ended"; state: "lapsed" | "released" | "booked" }
  | { status: "unknown" };

// The same mapping decideHoldState makes for a row that is not live, written here rather than borrowed
// from there because that function also answers for a business with no clock — a fact this path never
// reads, since it renders nothing and needs no timezone. A pending row that survived the cancel can
// only have done so on its expiry, so it is lapsed by construction rather than by inspection, and a
// swept one is lapsed by its status: one answer for two rows, exactly as on the page.
function endedStateOf(status: BookingStatus): "lapsed" | "released" | "booked" {
  switch (status) {
    case "pending":
    case "expired":
      return "lapsed";

    case "cancelled":
      return "released";

    // Nothing in this feature confirms a booking, so this is Feature 8's row. Answered rather than
    // folded into "lapsed", because a time that became a booking is not one that ran out of minutes,
    // and cancelling it here would be the one destructive thing this function could do.
    case "confirmed":
      return "booked";
  }
}

export type ReleaseOptions = {
  // One clock read, and the same boundary as the sweep: a hold at exactly its expiry is not live, so it
  // cannot be released, and the visitor is told it has ended.
  now?: Date;
};

export async function releaseHold(
  input: { holdId: string },
  options: ReleaseOptions = {},
): Promise<ReleaseResult> {
  const now = options.now ?? new Date();

  const cancelled = await cancelLiveHold(input.holdId, now);

  if (cancelled > 0) {
    return { status: "released", holdId: input.holdId };
  }

  // Nothing was cancelled, and the reason is worth exactly one more statement: an ended hold and an
  // identifier nobody ever held are different answers, and only the row can say which. Read after the
  // cancel rather than before it, so the common case — a visitor letting go of a hold they are looking
  // at — costs one statement and never reads a row it is about to change.
  const status = await getBookingStatus(input.holdId);

  if (!status) {
    return { status: "unknown" };
  }

  return { status: "already_ended", state: endedStateOf(status) };
}
