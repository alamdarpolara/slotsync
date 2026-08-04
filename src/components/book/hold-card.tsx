import Link from "next/link";

import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatDate, formatDuration, formatPrice } from "@/lib/format";
import { bookHref } from "@/lib/links";
import type { RenderedHold } from "@/services/hold";
import { utcToLocal } from "@/services/time";

import {
  HELD_UNTIL,
  holdCopyFor,
  PRICE_UNAVAILABLE,
  RELEASE_HOLD,
} from "./state-copy";

// One hold, described at the instant this page is read. Nothing here reads anything and nothing here
// ticks: the state and the instant the hold ends arrive decided by the service, from one clock read,
// so the card says what was true when the page was rendered and a visitor who wants to know whether
// it is still true reloads.
//
// The card is a heading-and-section like the day and refusal notices rather than a bare panel, because
// the sentence in its title is the whole answer to the question the address asked. CardTitle renders
// a div, so the heading is nested inside it: the primitive keeps its slot and its type, and the page
// keeps an outline a screen reader can move through.
//
// The identifier arrives beside the hold rather than inside it, and that is not redundancy: the read
// returns none on purpose, so nothing this page renders can leak an identifier it was not addressed
// with, and the address's own is the only one a release form has any business posting back. The action
// arrives as a prop for the reason the slot list's does — a component cannot reach into app, and the
// route that renders this card owns which action its form posts to.
export function HoldCard({
  hold,
  holdId,
  action,
}: {
  hold: RenderedHold;
  holdId: string;
  action: (input: FormData) => Promise<void>;
}) {
  const copy = holdCopyFor(hold.state);
  const { timezone } = hold.business;

  // Stored as instants, shown as wall clock: the same conversion the list of times made, so a hold and
  // the slot it came from cannot name the moment differently.
  const starts = utcToLocal(timezone, hold.hold.startsAt);
  const ends = utcToLocal(timezone, hold.hold.endsAt);

  // The slot's start and end are always on one local date — weekly hours and exception blocks are both
  // validated to end after they start on a single date — so the row below needs the date once. The
  // expiry is different and not rarely: a hold runs ten minutes from the request rather than from the
  // slot, so it falls on the day the visitor asked, which is usually the day before the time they
  // asked for and can be the one after a time chosen just before closing.
  // One value carrying both halves of the sentence — the wall clock and the instant behind it — so
  // the render below has one condition rather than two that have to agree about whether a hold is
  // running. Null for every state but the live one, which is the service's decision and not this
  // component's: see RenderedHold.heldUntil for why a hold that has ended names no time.
  const heldUntil =
    hold.heldUntil === null
      ? null
      : {
          ...utcToLocal(timezone, hold.heldUntil),
          iso: hold.heldUntil.toISOString(),
        };

  const price =
    formatPrice(hold.hold.price, hold.hold.currency) ?? PRICE_UNAVAILABLE;

  return (
    <Card aria-labelledby="the-hold" className="w-full max-w-md">
      <CardHeader>
        <CardTitle>
          <h2
            id="the-hold"
            className="font-heading text-base leading-snug font-medium"
          >
            {copy.title}
          </h2>
        </CardTitle>
        <CardDescription>{copy.description}</CardDescription>
      </CardHeader>

