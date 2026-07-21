import Link from "next/link";

import { StateMessage } from "@/components/state-message";
import { Button } from "@/components/ui/button";
import { bookHref } from "@/lib/links";

// The page calls notFound() for a well-formed link to a service the business does not offer, which
// covers a service that was retired and an identifier that never existed alike. The response cannot
// carry a 404 status, because the prerendered shell has already been flushed by the time the page
// has read the catalogue; what it does carry is a noindex meta tag and this boundary, which is the
// nearest one to the page and so the one the visitor is shown. It offers the way back they can act
// on: the picker, which lists only what is still offered.
export default function BookNotFound() {
  return (
    <StateMessage
      title="That service is not available"
      description="The service in this link is not one this business is offering, so there are no times to show for it."
    >
      <Button asChild>
        <Link href={bookHref({})}>Choose a service</Link>
      </Button>
    </StateMessage>
  );
}
