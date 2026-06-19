"use client";

import { StateMessage } from "@/components/state-message";
import { Button } from "@/components/ui/button";

export default function Error({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <StateMessage
      title="Something went wrong"
      description="This page could not be loaded. Try again to pick up where you left off."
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
