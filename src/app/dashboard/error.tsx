"use client";

import { StateMessage } from "@/components/state-message";
import { Button } from "@/components/ui/button";

// Only unexpected failures land here: the page turns a denied owner check into its own state,
// because production strips a server error down to a generic message and a digest.
export default function DashboardError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <StateMessage
      title="Something went wrong"
      description="The dashboard could not be loaded. Try again to pick up where you left off."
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
