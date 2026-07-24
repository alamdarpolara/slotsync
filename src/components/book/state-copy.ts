import { HOLD_MINUTES } from "@/config/booking";
import type { BookNotice, PayNotice } from "@/lib/links";
import type { PageState } from "@/services/booking";
import type { HoldPageState } from "@/services/hold";
import type { PaymentReturnState } from "@/services/payments/return";

// The states that need a sentence of their own. The other three are the page working rather than
// explaining itself: the picker and the list of times are their own content, and a service that is
// not offered is answered by the route's not-found boundary.
export type ExplainedState = Exclude<
  PageState,
  "picker" | "slots" | "service_not_found"
>;

export type StateCopy = {
  title: string;
  description: string;
};

// One honest sentence per state, and nothing that promises a booking this page cannot make. No
// sentence names the day either: the navigator above the notice already shows which day is being
// explained, and a second copy of it could only disagree with the first.
export function copyFor(state: ExplainedState): StateCopy {
  switch (state) {
    case "not_configured":
      return {
        title: "Not booking yet",
        description:
          "This business has not finished setting up, so there are no times to show. Please check back later.",
      };

    case "no_services":
      return {
        title: "Nothing to book yet",
        description:
          "This business has not published any services. Please check back later.",
      };

    case "malformed_link":
      return {
        title: "That link does not open a day",
        description:
          "Something in this address is not a service or a date this page can read. Choose a service to see the times that are free.",
      };

    // The row is stored with a duration that cannot sit on the grid, which is the business's to
    // fix. Saying "try again later" would promise a change nobody has made.
    case "service_degraded":
      return {
        title: "This service cannot be booked online",
        description:
          "Its times cannot be worked out, so it is not offered here. Please choose one of the other services.",
      };

    // Written as an exception on that date, which is a decision rather than a routine.
    case "closed_date":
      return {
        title: "Closed on this day",
        description:
          "The business is closed and is not taking bookings. Please try another day.",
      };

    // No hours for that weekday, which is the routine rather than a decision about one date.
    case "day_not_operated":
      return {
        title: "Not open on this day",
        description:
          "The business does not take bookings on this day of the week. Please try another day.",
      };

    // Also the answer for today once the last hour has gone, so it does not say "that day is over".
    case "all_slots_past":
      return {
        title: "That day has already gone",
        description:
          "Every hour of it is in the past, so there is nothing left to show. Please try a later day.",
      };

    case "no_slots_left":
      return {
        title: "No times left on this day",
        description:
          "Every time on this day is already taken. Please try another day.",
      };
  }
}

// What choosing one of the times does, said above them rather than on the page the choice lands on:
// ten minutes is a consequence a visitor should know about before clicking, not after. The number is
// the config that decides it, so the sentence cannot outlive the duration, and the second half is the
// honest limit — holding a time is not booking one. It used to end by saying this page cannot take a
// booking, which was true while a hold was the last step anybody reached; the hold page now has a pay
// step on it, so the sentence says where a booking becomes one instead of denying it can.
export function holdLine(minutes: number = HOLD_MINUTES): string {
  return `Choosing a time holds it for ${minutes} minutes. It is not a booking — the payment page it leads to is where one is made.`;
}

// The states a hold address answers with that need words. `unknown` is absent for the reason
// `service_not_found` is: an address matching no row is answered by the route's not-found boundary,
// which is a page rather than a sentence, and a sentence here would be a second answer to one
// question.
export type ExplainedHoldState = Exclude<HoldPageState, "unknown">;

// The words around the one clock this page exists to show: the instant the hold ends. Written as the
// pieces either side of two elements rather than as a template, because both values are rendered as
// <time> elements carrying what they mean — a template would have to interpolate strings, and then a
// screen reader would read a wall clock with no instant behind it and a browser would have nothing to
// convert. No number lives in any piece: the only numbers the sentence carries are the formatters'.
//
// The date is named every time rather than only when it differs from the slot's, because a hold runs
// ten minutes from the request and a request is usually made before the day it is for: "until 23:38"
// beside a row saying the time is tomorrow morning is the one ambiguity this page exists to remove, and
// a rule that named the date only at midnight would leave it in place all day.
export const HELD_UNTIL = {
  before: "Held for you until",
  between: "on",
  after: ".",
} as const;

// One honest sentence per state a hold can be in when somebody reads the address. Nothing here
// promises a booking, because holding a time is not booking one: the live state points at the form that
// is what makes one, and the other four describe a hold that has ended, where that form is not on the
// page and no sentence may imply it is. No sentence blames the visitor for a hold that ended either,
// which is a fact about ten minutes rather than a fault of theirs.
//
// The four states below `not_configured` are the same hold at four moments, so they share their
// subject and differ in what is true of it — which is the point of giving each one words rather than
// one sentence for all four: a visitor who reloads after the ten minutes has to be told the hold has
// ended, and a visitor who reloads a hold somebody let go has to be told something different.
export function holdCopyFor(state: ExplainedHoldState): StateCopy {
  switch (state) {
    // The row is there but there is no clock to describe it in: no settings row, or a timezone Intl
    // does not recognise. Not the picker's sentence, because the fact is not the same — a time cannot
    // be shown at all there, whereas here one time exists and cannot be placed on a wall clock.
    case "not_configured":
      return {
        title: "The times on this page cannot be shown",
        description:
          "This business has not finished setting up, so there is no clock to say when a held time ends. Please check back later.",
      };

    case "live":
      return {
        title: "That time is being held for you",
        // The step below this sentence is the form that collects the details a booking is made from,
        // so the sentence names it rather than denying the page can book — a claim about the page's
        // own contents, which is the one kind of claim it can make without reading anything else.
        description:
          "It is not a booking yet. Holding a time keeps it off the list while you decide, and the form below is what turns it into one.",
      };

    // Ten minutes gone by, whether or not anything has swept the row. Deliberately silent about
    // whether the time is still free: an ended hold puts it back on the list, and by the moment this
    // is read somebody may already have chosen it. Promising a free time would be the one claim this
    // page cannot check.
    case "lapsed":
      return {
        title: "That hold has ended",
        description:
          "The time is no longer being kept for you, and it may already have been chosen. Please choose a time again if you would still like one.",
      };

    // The row a release writes, so these are the words a visitor arrives at after letting a hold go —
    // and at again on the second click of a double click, or on a reload afterwards. They differ from
    // `lapsed` on purpose: a cancelled row is not a hold that ran out of time, and calling it one would
    // be the only false sentence available.
    case "released":
      return {
        title: "That hold was let go",
        description:
          "The time is no longer being kept for you. Please choose a time again if you would still like one.",
      };

    // The row became a booking. "Booked" is what the database calls it and what the visitor needs to
    // hear, and it is not a promise: the promise this feature cannot keep is taking one here.
    case "booked":
      return {
        title: "That time is already spoken for",
        description:
          "It has become a booking, so it is not being held for you. Please choose another time.",
      };
  }
}

// The sentence two of the refusals share, written once so that they cannot drift apart: see the case
// below for why they are one sentence rather than two.
const TIME_NOT_AVAILABLE: StateCopy = {
  title: "That time is not available",
  description:
    "The time you asked for cannot be held. Please choose one of the times that are free.",
};

// One honest sentence per refusal a customer can be told about: the reason a hold was refused is
// decided by the hold, so nothing here works out why anything happened, and no sentence repeats the
// day — the navigator above it already says which day is being explained. Both panels can be on the
// page at once, so no words here are shared with copyFor either. Two of the six hold refusals share
// words with each other, on purpose, and the seventh — the limiter's — shares none with any of them,
// because it is the one refusal that is not about a time at all.
export function noticeCopyFor(notice: BookNotice): StateCopy {
  switch (notice) {
    // The identifier in the link matches no row the page can offer: retired between the click and the
    // reload, or a link built by hand.
    case "unknown_service":
      return {
        title: "That service is not offered here",
        description:
          "The time you chose belongs to a service this page cannot offer. Choose a service to see the times that are free.",
      };

    // Named by the row rather than inferred from an empty day, which is why the customer is told the
    // service stopped being offered instead of being shown a day with nothing on it.
    case "service_inactive":
      return {
        title: "That service is not open to bookings",
        description:
          "The business has stopped offering it, so the time you chose is not available. Please choose one of the other services.",
      };

    case "price_unavailable":
      return {
        title: "That service has no price to show",
        description:
          "Its price cannot be shown here, so the time you chose cannot be held. Please choose one of the other services.",
      };

    // Two refusals, one sentence, and the sharing is the point. `just_taken` fires both when the day
    // answered `fully_booked` and when the exclusion constraint said a row got there first, so a
    // sentence claiming somebody beat the visitor to it would be false in the first of those — the day
    // can have been full for a week. The one below is true whichever fired, and true of
    // `slot_not_offered` too, where the instant was never on offer at all. Which of the three happened
    // is the log's business; the customer is told the one thing they can act on.
    case "slot_not_offered":
    case "just_taken":
      return TIME_NOT_AVAILABLE;

    // One token, two different slots: a stale form in a second tab, or a link replayed after the day
    // moved. Saying which would guess; saying what to do next does not.
    case "hold_already_exists":
      return {
        title: "That request had already been sent",
        description:
          "The time you asked for could not be held, because the same request had already held a different one. Please choose a time again.",
      };

    // The limiter's refusal, and the only one here that is not about a time: the slot may well be free
    // and this page is not in a position to say either way, so nothing is claimed about it. Two rules
    // shape the sentence. It names a rate rather than a person — "too many requests" is a fact about a
    // window, where "you made too many requests" would be an accusation this server cannot support,
    // since it counts an address and not an identity, and a household behind one connection shares that
    // address. And it names no number, for the reason every other sentence here does: a duration in
    // copy is a second spelling of a constant in code, and the two drift.
    //
    // It shares no sentence with the six above, which is what makes it worth having. `just_taken` would
    // be the tempting reuse and it is false here — nobody took the time — which is exactly why the
    // Feature 7 README's promise of that name is corrected rather than kept.
    case "too_many_attempts":
      return {
        title: "Too many requests in a short while",
        description:
          "This page has had to stop taking new requests for a little while, so that the times being held for other people stay held. Please come back and try again in a few minutes.",
      };
  }
}

// One honest sentence per reason a payment did not happen, and the six are the six words a hold
// address can carry — see PAY_NOTICES for why the vocabulary stops there. Written beside the booking
// refusals rather than folded into `noticeCopyFor`, because the two lists answer different questions
// on different pages, and one switch over twelve names would be a table where half the rows cannot
// occur on the page reading it.
//
// Two rules every sentence here follows. It says what this page has rather than what the provider did:
// a provider's own words are written for an engineer and stop at the log, and three of the six — a
// timeout, a service that cannot be reached, an answer that could not be read — leave this server
// genuinely unable to say what happened on the other side, so nothing here claims a charge was made or
// avoided. And it ends in a step the visitor can take where they are standing, which on this page is
// nearly always the form below the sentence: a refusal that only describes itself leaves somebody
// staring at it.
export function payNoticeCopyFor(notice: PayNotice): StateCopy {
  switch (notice) {
    case "timeout":
      return {
        title: "The payment service did not answer in time",
        description:
          "It gave no answer before this page stopped waiting, so there is no payment to continue with. Your time is still being held — please try again.",
      };

    case "refused":
      return {
        title: "The payment was turned down",
        description:
          "The payment service would not take this request. Your time is still being held, so please try again — and choose another time if it is turned down a second time.",
      };

    case "unavailable":
      return {
        title: "The payment service cannot be reached",
        description:
          "It is not answering at all, which is nothing you did. Your time is still being held — please try again in a moment.",
      };

    case "malformed":
      return {
        title: "The payment answer could not be read",
        description:
          "The payment service replied with something this page could not use, so no payment came of it. Your time is still being held — please try again.",
      };

    // The provider had already seen that request, so a second one was not made. What it means here is
    // narrower than it sounds: the claim that attempt made is marked failed, which frees the retry, and
    // the next attempt claims a row of its own — so "please try again" is an answer and not a shrug.
    case "duplicate":
      return {
        title: "This payment had already been asked for",
        description:
          "The payment service had already seen that request, so it was not sent a second time. Your time is still being held — please try again.",
      };

    // The one refusal that is about this deployment rather than about the request: no credentials for
    // the currency this service is priced in. Trying harder cannot fix it, so the step offered is the
    // business and not the button.
    case "not_configured":
      return {
        title: "This business cannot take a payment yet",
        description:
          "How it takes payments has not been set up, so there is nothing on this page to pay with. Your time is still being held, but please get in touch with the business rather than waiting on it.",
      };
  }
}

// The pay step's own words. The heading names the step rather than the money, because what happens
// here is that three details are handed over and a payment is begun somewhere else; and the sentence
// under it makes the one promise this page can keep about charging, said once for the form rather than
// repeated in six refusals — no money moves in this step, whichever provider the currency routes to.
export const PAY_STEP = {
  heading: "Pay for this time",
  description:
    "The business needs these three details for the booking. Nothing is charged by this form: the payment happens in the step after it.",
  submit: "Continue to payment",
} as const;

// The three fields: the name the action reads, the label a person reads, and the autocomplete a browser
// fills it from. One list rather than the same shape written three times in the markup, so a label
// cannot drift from the field it labels and one field cannot be left asking a browser for nothing.
export const PAY_FIELDS = [
  {
    name: "customerName",
    label: "Your name",
    type: "text",
    autoComplete: "name",
  },
  {
    name: "customerEmail",
    label: "Email address",
    type: "email",
    autoComplete: "email",
  },
  {
    name: "customerPhone",
    label: "Phone number",
    type: "tel",
    autoComplete: "tel",
  },
] as const;

// The pay control's own words: the one component in the customer's booking surface that runs in the
// browser, and the four sentences it can need. They live here rather than in the component for the
// reason the rest do — a sentence in a table can be read against every other sentence in the tables,
// and a sentence inside a `useState` branch cannot.
//
// Two rules shape them. Neither claims anything about money, because the failure the browser is told
// about and the row the webhook writes are two different sources and this page has only the first. And
// the degraded state ends in a step rather than a description: a sentence that says a script did not
// arrive, above a button that does nothing when pressed, is the failure this component exists to avoid.
export const PAY_CONTROL = {
  // The action, named for what it opens rather than for what it costs.
  open: "Open the payment window",
  // Disabled and present rather than absent, so the page does not move when the script arrives.
  loading: "Loading the payment window…",
  // The same action asked a second time, which is the only step that exists when a script is missing.
  retry: "Try loading it again",
  // Primary action when a hosted checkout session already exists on a live hold.
  resume: "Resume payment",
  resumeDescription:
    "Your details are saved for this hold. Continue where you left off to complete payment.",
  scriptFailed:
    "The payment window could not be loaded. Your time is still being held — try loading it again, or choose another time if it keeps failing.",
  paymentFailed:
    "That payment did not go through. Your time is still being held — you can open the payment window again.",
} as const;

// The verb on the one control a hold page has. "Let go" rather than "cancel", because cancelling reads
// as undoing a booking and a hold is not one — and the sentence the visitor gets afterwards, "That hold
// was let go", uses the same words, so a control and its consequence cannot sound like two different
// things happened. No confirmation is asked for: the click frees a time for ten minutes' worth of
// somebody else's choosing, and the way back is the same picker the footer already links to.
export const RELEASE_HOLD = "Let go of this hold";

// The words for a price with no exponent to divide by, where the formatter answers null rather than
// invent an amount. They name no number, because the only number available is the stored integer a
// customer can do nothing with; it stays in the log and in the owner's read.
export const PRICE_UNAVAILABLE = "Price unavailable";

// A service whose duration cannot sit on the grid is still one the business offers, so the picker
// names it instead of leaving a hole in the catalogue where a visitor would look for it. The
// sentence is the same fact the degraded notice states, for the case where nobody has chosen it
// yet; null when every service listed can be booked, so the picker adds nothing to say.
export function unavailableServicesLine(
  names: readonly string[],
): string | null {
  if (names.length === 0) {
    return null;
  }

  const last = names.at(-1) ?? "";
  const head = names.slice(0, -1);

  if (head.length === 0) {
    return `${last} cannot be booked online.`;
  }

  // Two names read as a pair and three or more as a list, so the comma before "and" only appears
  // where there is something to separate.
  if (head.length === 1) {
    return `${head.at(0) ?? ""} and ${last} cannot be booked online.`;
  }

  return `${head.join(", ")} and ${last} cannot be booked online.`;
}

// A provider return is only a request to look again; these five sentences are selected from stored
// booking and payment state, never from the return URL.
export function paymentReturnCopyFor(state: PaymentReturnState): StateCopy {
  switch (state) {
    case "confirmed":
      return {
        title: "Payment confirmed",
        description: "Your payment is confirmed and the time is booked.",
      };

    case "confirming":
      return {
        title: "Confirming your payment",
        description:
          "We are still waiting for the provider's response. If you completed checkout, please give us a moment and check this page again.",
      };

    case "refunded":
      return {
        title: "Your payment has been refunded",
        description:
          "This booking is not going ahead, and the payment has been returned to the original payment method.",
      };

    case "refund_required":
      return {
        title: "Your payment will be refunded",
        description:
          "This booking is not going ahead, and a full refund of the payment is required.",
      };

    case "unpaid":
      return {
        title: "No payment recorded",
        description:
          "There is no payment recorded for this time. Return to the booking page if you would like to choose a time again.",
      };
  }
}
