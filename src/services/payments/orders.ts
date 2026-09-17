import { getDb, type DbExecutor } from "@/db";
import { DbConflictError } from "@/db/errors";
import { expireStaleHolds } from "@/db/queries/bookings";
import {
  beginPaymentInsert,
  failPaymentClaim,
  findLivePaymentByBooking,
  getPayableBooking,
  insertPaymentClaim,
  recordProviderOrder,
  storeCustomerDetails,
  undoPaymentInsert,
  type PaymentRow,
} from "@/db/queries/payments";
import { customerDetailsSchema } from "@/validation/customer";
import { toIssues, type ValidationIssue } from "@/validation/result";

import { readBusinessContext } from "../business";
import type {
  OrderFailureReason,
  PaymentProvider,
  ProviderName,
} from "./provider";
import { providerForCurrency, providerForName } from "./routing";
import type { Transport } from "./transport";

// Making an order: one transaction that claims the booking, one provider call after it commits, and one
// short transaction that records what the provider answered.
//
// The split is the whole design. A network call held inside a row lock is how a connection pool gets
// exhausted by one slow provider — ten customers paying at once against a provider that takes four
// seconds is ten connections held for four seconds each, and the eleventh request cannot reach the
// database to find out whether it is even allowed to try. So the claim is committed first, which is also
// what makes the claim worth having: `payments_booking_live_unique` decides the winner of a double click
// before either request has spoken to a provider, and the loser never makes an order that would have to
// be abandoned at somebody else's API.
//
// The price of the split is a window in which the ledger has claimed a booking and no order exists yet.
// That window is why `provider_order_id` is nullable, and every path through it is written down below
// rather than left to be discovered by whoever reads the row.

// What the pay step hands over. Three details and the booking they are for — and no amount, no currency
// and no service id, because those come from the rows the booking already points at. A caller that
// supplies an amount is not overridden or corrected; there is nowhere to put one.
export type OrderInput = {
  // The booking's own identifier. The hold link carries it as a path segment and the pay form carries it
  // back, and it is the same value the provider is given as its reference.
  holdId: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
};

export type OrderOptions = {
  // One read of the clock for the whole decision, so the sweep and the expiry check answer to the same
  // instant and a caller that pins it gets a repeatable decision.
  now?: Date;
  // Injectable, so a case can hand the providers a script instead of a network. Defaults to the real
  // transport inside `providerForCurrency`.
  transport?: Transport;
};

// Why an order did not happen. The first three are about the booking and the catalogue; the rest are the
// provider's own six, which arrive unchanged so that a refusal carries the same reason whether it was
// decided here or answered by a provider.
export type OrderRefusal =
  // No booking with that identifier. Not distinguished from one that was never there, because the answer
  // to a stranger's guess and to a stale link is the same sentence and neither gets a row.
  | "hold_not_found"
  // The hold lapsed, was released, or has already become something else. Which of those it was is not
  // carried here: the hold page reads the row again when it renders and says the state that is true at
  // the moment it was asked, which is a better source than a reason copied out of a transaction that has
  // since committed.
  | "hold_ended"
  // The catalogue cannot be charged for this service. The booking page's own word for a price that cannot
  // be used, reused rather than renamed so that one notice has one sentence waiting for it.
  | "price_unavailable"
  | OrderFailureReason;

// What a successful order is. The redirect URL is here and only here: it is used once, in the response
// that created it, and never persisted, because a stored provider URL is one an email prefetcher can
// consume before the customer clicks it.
export type PlacedOrder = {
  paymentId: string;
  provider: ProviderName;
  providerOrderId: string;
  amount: number;
  currency: string;
  redirectUrl: string | null;
};

// What a second request is answered with: the order the first one made.
export type ExistingOrder = {
  paymentId: string;
  provider: ProviderName;
  // Null when the winner is still inside the window between its claim and its write-back — the second of
  // two concurrent requests can collide on a row that has no reference yet. It is reported as null rather
  // than waited for, because waiting would mean holding a request open on another request's network call.
  providerOrderId: string | null;
  amount: number;
  currency: string;
};

export type OrderOutcome =
  | { status: "ordered"; order: PlacedOrder }
  // Not a refusal and not a failure: somebody already did this, and here is what they made.
  | { status: "already_ordered"; payment: ExistingOrder }
  | { status: "refused"; reason: OrderRefusal; message?: string }
  | { status: "invalid"; issues: ValidationIssue[] };

const refused = (reason: OrderRefusal, message?: string): OrderOutcome => ({
  status: "refused",
  reason,
  ...(message === undefined ? {} : { message }),
});

const invalid = (issues: ValidationIssue[]): OrderOutcome => ({
  status: "invalid",
  issues,
});

// What the first transaction decided, and therefore what the part after the commit has to do.
type ClaimDecision =
  | {
      kind: "claimed";
      row: PaymentRow;
      // The provider constructed inside the transaction, carried out of it. Constructing it again after
      // the commit would re-derive a decision that has already been made and already been paid for with
      // a read of the environment, and the two constructions could disagree about nothing at all — which
      // is exactly the kind of second source of truth this feature keeps removing.
      provider: PaymentProvider;
      request: OrderRequestForProvider;
    }
  | { kind: "winner"; row: PaymentRow }
  | { kind: "outcome"; outcome: OrderOutcome };

type OrderRequestForProvider = {
  bookingId: string;
  amount: number;
  currency: string;
  description: string;
};

const existingOrderOf = (row: PaymentRow): ExistingOrder => ({
  paymentId: row.id,
  provider: row.provider,
  providerOrderId: row.providerOrderId,
  amount: row.amount,
  currency: row.currency,
});

export async function placeOrder(
  input: OrderInput,
  options: OrderOptions = {},
): Promise<OrderOutcome> {
  const now = options.now ?? new Date();

  const decision = await getDb().transaction(
    async (executor): Promise<ClaimDecision> => {
      // The sweep first, in the transaction that owns the work that follows, so everything below
      // describes this instant: a hold that lapsed a moment ago is already `expired` and its slot is back
      // in the day rather than being held by a row that is about to be charged for.
      await expireStaleHolds(now, executor);

      const booking = await getPayableBooking(input.holdId, executor);

      if (booking === undefined) {
        return { kind: "outcome", outcome: refused("hold_not_found") };
      }

      if (booking.status !== "pending") {
        return { kind: "outcome", outcome: refused("hold_ended") };
      }

      // `bookings_hold_invariant` ties the status to the expiry, so a pending row without one is a fault
      // rather than a hold — and a fault is the one thing this function is allowed to throw.
      if (booking.holdExpiresAt === null) {
        throw new Error(
          `The database returned a pending booking with no hold expiry: ${booking.bookingId}`,
        );
      }

      // Strictly ahead of the same `now` the sweep used. A hold expiring exactly at this instant has
      // already been swept, and one that survives the sweep but expires before the charge would be a
      // charge against a slot the day has taken back.
      if (booking.holdExpiresAt.getTime() <= now.getTime()) {
        return { kind: "outcome", outcome: refused("hold_ended") };
      }

      // Before the details are validated or stored, because there is no point holding either for a
      // service that cannot be charged for. `services_price_non_negative` allows a zero price and
      // `payments_amount_positive` refuses one, so a free service can be held and cannot be paid for:
      // a check violation would arrive as a fault, and this is not a fault but a catalogue that offers
      // something the payment path cannot honour.
      if (booking.servicePrice <= 0) {
        return { kind: "outcome", outcome: refused("price_unavailable") };
      }

      // The phone half of the details cannot be decided without the business's own timezone, which is
      // read inside this transaction so it is the row this transaction can see.
      const context = await readBusinessContext(executor);

      if (!context.ok) {
        return { kind: "outcome", outcome: invalid(context.issues) };
      }

      const details = customerDetailsSchema(
        context.settings.timezone,
      ).safeParse({
        customerName: input.customerName,
        customerEmail: input.customerEmail,
        customerPhone: input.customerPhone,
      });

      if (!details.success) {
        return { kind: "outcome", outcome: invalid(toIssues(details.error)) };
      }

      const selection = providerForCurrency(
        booking.serviceCurrency,
        options.transport,
      );

      if (!selection.ok) {
        // Refused before any order exists, so no provider is left holding an order for a charge that
        // could never have been made. `not_configured` arrives here too: this is the one place that
        // constructs a provider, so it is the one place that catches the throw.
        return {
          kind: "outcome",
          outcome: refused(selection.failure.reason, selection.failure.message),
        };
      }

      const request = {
        bookingId: booking.bookingId,
        amount: booking.servicePrice,
        currency: booking.serviceCurrency,
        description: booking.serviceName,
      };
      const claim = await claimPayment(executor, request, selection.name);

      if ("winner" in claim) {
        return { kind: "winner", row: claim.winner };
      }

      if ("outcome" in claim) {
        return claim;
      }

      // Written after the claim and not before it, so that the request which holds the claim is the
      // request whose details are stored. The other order is the one the plan describes and it has a
      // consequence worth more than the ordering: two concurrent requests each write all three columns
      // before either reaches the insert, so the loser's details would be committed over the winner's,
      // and "which one won and why" would have no answer. Here the loser never writes at all, the
      // triple on the row is the claim holder's, and it is still written before the provider is called
      // — which is what leaves it stored when the provider fails, so a retry is one click down the
      // same path rather than a form to fill in again.
      await storeCustomerDetails(booking.bookingId, details.data, executor);

      return {
        kind: "claimed",
        row: claim.row,
        provider: selection.provider,
        request,
      };
    },
  );

  if (decision.kind === "outcome") {
    return decision.outcome;
  }

  // The loser of a double click is answered with the order the winner made, which is the same recovery
  // `holdSlot` already uses for a replayed hold token: the second request gets what it meant to get
  // rather than an error about having been second.
  if (decision.kind === "winner") {
    return {
      status: "already_ordered",
      payment: existingOrderOf(decision.row),
    };
  }

  // ---------------------------------------------------------------------------------------------
  // After the commit. Nothing below holds a row lock, and everything below can fail without losing the
  // claim — which is the point of having committed it.
  // ---------------------------------------------------------------------------------------------

  const result = await decision.provider.createOrder(decision.request);

  if (!result.ok) {
    // The hold stays alive, its expiry is untouched, and the three details stay stored. The claim is
    // marked `failed`, which is what frees the retry: `payments_booking_live_unique` excludes failed rows
    // by name, so **a retry is one click down the same path** and nothing has to delete the record of the
    // attempt that was refused. The row keeps the amount and currency it was claimed with, so an owner
    // asking what happened later gets an answer out of the ledger rather than out of a log.
    await getDb().transaction(async (executor) => {
      await failPaymentClaim(decision.row.id, executor);
    });

    return refused(result.failure.reason, result.failure.message);
  }

  // The amount and the currency are the ones read from the service row and never the provider's echo,
  // even though the provider echoes them: an echo is the one value in this exchange that a compromised
  // or confused provider could change, and the contract already asserts every implementation answers
  // with the amount it was given.
  const written = await getDb().transaction(async (executor) =>
    recordProviderOrder(
      decision.row.id,
      result.order.providerOrderId,
      executor,
    ),
  );

  if (written === undefined) {
    // The provider has an order and the ledger could not record its reference. Left loud rather than
    // recovered, and the claim deliberately stays live: marking it failed would free the way for a second
    // order at a provider that already holds one, which is a double charge, and deleting it would lose
    // the only record that the first one happened. A stuck claim blocks a retry and is a fault somebody
    // has to look at, which is the safe direction to fail with money. A delivery about that order will
    // arrive unmatched, and an unmatched delivery is recorded and confirms nothing.
    throw new Error(
      `The provider answered with an order this ledger could not record: booking ${decision.row.bookingId}, provider ${decision.row.provider}`,
    );
  }

  return {
    status: "ordered",
    order: {
      paymentId: written.id,
      provider: written.provider,
      providerOrderId: written.providerOrderId ?? result.order.providerOrderId,
      amount: written.amount,
      currency: written.currency,
      redirectUrl: result.order.redirectUrl,
    },
  };
}

// The claim, taken inside a savepoint, with the collision answered by reading the row that won.
//
// Two attempts rather than one because the row that caused the first collision can be marked `failed`
// and committed between the collision and the read that follows it — the winner's provider call failed
// while this request was waiting on the index. At that moment the claim is free again, and the honest
// answer is to take it rather than to tell a customer something that is not true. A third collision is
// not a race anybody can describe, so it is a fault.
async function claimPayment(
  executor: DbExecutor,
  request: OrderRequestForProvider,
  provider: ProviderName,
): Promise<
  | { row: PaymentRow }
  | { winner: PaymentRow }
  | { kind: "outcome"; outcome: OrderOutcome }
> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    await beginPaymentInsert(executor);

    try {
      return {
        row: await insertPaymentClaim(
          {
            bookingId: request.bookingId,
            provider,
            amount: request.amount,
            currency: request.currency,
          },
          executor,
        ),
      };
    } catch (error) {
      await undoPaymentInsert(executor);

      if (
        !(error instanceof DbConflictError) ||
        error.constraint !== "payments_booking_live_unique"
      ) {
        // Anything else is a fault, and a fault is not a refusal.
        throw error;
      }

      const winner = await findLivePaymentByBooking(
        request.bookingId,
        executor,
      );

      if (winner !== undefined) {
        return { winner };
      }
    }
  }

  throw new Error(
    `Two payment claims collided for one booking and neither left a row to read: ${request.bookingId}`,
  );
}

export type ResumeOrderOutcome =
  | { status: "redirect"; redirectUrl: string }
  | { status: "no_redirect" }
  | { status: "refused"; reason: OrderRefusal; message?: string };

// Re-fetches the live hosted Checkout redirect URL for an existing `created` payment row on a live hold
// without persisting the provider URL in PostgreSQL or rendering it into HTML.
export async function resumeOrderRedirect(
  holdId: string,
  options: OrderOptions = {},
): Promise<ResumeOrderOutcome> {
  const now = options.now ?? new Date();

  const decision = await getDb().transaction(async (executor) => {
    await expireStaleHolds(now, executor);

    const booking = await getPayableBooking(holdId, executor);

    if (booking === undefined) {
      return { kind: "refused" as const, reason: "hold_not_found" as const };
    }

    if (
      booking.status !== "pending" ||
      booking.holdExpiresAt === null ||
      booking.holdExpiresAt.getTime() <= now.getTime()
    ) {
      return { kind: "refused" as const, reason: "hold_ended" as const };
    }

    const live = await findLivePaymentByBooking(holdId, executor);

    if (
      live === undefined ||
      live.status !== "created" ||
      live.providerOrderId === null
    ) {
      return { kind: "no_redirect" as const };
    }

    const selection = providerForName(live.provider, options.transport);

    if (!selection.ok) {
      return {
        kind: "refused" as const,
        reason: selection.failure.reason,
        message: selection.failure.message,
      };
    }

    return {
      kind: "lookup" as const,
      provider: selection.provider,
      providerOrderId: live.providerOrderId,
    };
  });

  if (decision.kind === "no_redirect") {
    return { status: "no_redirect" };
  }

  if (decision.kind === "refused") {
    return {
      status: "refused",
      reason: decision.reason,
      ...(decision.message === undefined ? {} : { message: decision.message }),
    };
  }

  if (decision.provider.retrieveOrderRedirectUrl === undefined) {
    return { status: "no_redirect" };
  }

  const lookup = await decision.provider.retrieveOrderRedirectUrl(
    decision.providerOrderId,
  );

  if (!lookup.ok) {
    return {
      status: "refused",
      reason: lookup.failure.reason,
      ...(lookup.failure.message === undefined
        ? {}
        : { message: lookup.failure.message }),
    };
  }

  if (lookup.redirectUrl === null) {
    return { status: "no_redirect" };
  }

  return { status: "redirect", redirectUrl: lookup.redirectUrl };
}
