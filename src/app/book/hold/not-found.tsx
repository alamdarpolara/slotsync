import Link from "next/link";

import { StateMessage } from "@/components/state-message";
import { Button } from "@/components/ui/button";
import { bookHref } from "@/lib/links";

// The boundary nearest the hold page, so it is the one a visitor is shown when the page calls
// notFound() — and the booking page's boundary above it would be the wrong answer here, since it
// explains a service that is not offered and nothing on this route chose one.
//
// One boundary for both ways the page can get here: an identifier that matches no row, and an address
// that is not an identifier at all. They are the same fact from where a visitor stands, so they get one
// sentence, and it does not say which of the two happened — that would tell whoever is guessing
// identifiers something about the ones that exist.
//
// A hold that has ended is not this page. It is a real row with a real answer, rendered by the page at
// HTTP 200: ending is what holds do, and answering it with a dead address would make the ten minutes
// look like a mistake.
export default function HoldNotFound() {
  return (
    <StateMessage
      title="No hold matches this address"
      description="This address does not name a time that is being held here, or one that was. Choose a time to start a new hold."
    >
      <Button asChild>
        <Link href={bookHref({})}>Choose a time</Link>
      </Button>
    </StateMessage>
  );
}
