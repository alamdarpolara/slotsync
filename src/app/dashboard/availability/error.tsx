"use client";

import Link from "next/link";

import { StateMessage } from "@/components/state-message";
import { Button } from "@/components/ui/button";
import { DASHBOARD_PATH } from "@/lib/links";

export default function AvailabilityError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <StateMessage
      title="Availability could not be loaded"
      description="An unexpected error prevented loading weekly hours and date exceptions."
    >
      <div className="flex flex-wrap items-center justify-center gap-3">
        <Button type="button" onClick={reset}>
          Try again
        </Button>
        <Button asChild variant="outline">
          <Link href={DASHBOARD_PATH}>Back to bookings</Link>
        </Button>
      </div>
      {error.digest ? (
        <p className="text-xs text-muted-foreground">
          Reference: {error.digest}
        </p>
      ) : null}
    </StateMessage>
  );
}
