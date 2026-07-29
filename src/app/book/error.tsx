"use client";

import { StateMessage } from "@/components/state-message";
import { Button } from "@/components/ui/button";

// Only an unexpected failure reaches this boundary. A link that cannot be read, a day with nothing
// free and a service whose stored row cannot produce a grid are all states the page renders itself,
// and a service that is not offered answers 404, so none of them are described here. Production
// strips a server error down to a digest, which is why the digest is the only detail shown.
export default function BookError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <StateMessage
      title="Something went wrong"
      description="The booking times could not be loaded. Try again, and if it keeps happening please come back later."
    >
      <Button type="button" onClick={reset}>
        Try again
      </Button>
      {error.digest ? (
        <p className="text-xs text-muted-foreground">
          Reference: {error.digest}
        </p>
      ) : null}
    </StateMessage>
  );
}
