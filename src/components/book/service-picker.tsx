import { Check, Clock } from "lucide-react";
import Link from "next/link";

import { Badge } from "@/components/ui/badge";
import { formatDuration, formatPrice } from "@/lib/format";
import { bookHref } from "@/lib/links";
import { cn } from "@/lib/utils";
import type { OfferedService } from "@/services/booking";

import { PRICE_UNAVAILABLE, unavailableServicesLine } from "./state-copy";

export function ServicePicker({
  services,
  date,
  selectedId,
  compact = false,
}: {
  services: readonly OfferedService[];
  date: string | null;
  selectedId: string | null;
  compact?: boolean;
}) {
  const choosable = services.filter((service) => service.bookable);
  const unavailable = unavailableServicesLine(
    services
      .filter((service) => !service.bookable)
      .map((service) => service.name),
  );

  return (
    <section
      aria-labelledby="choose-a-service"
      className={cn(
        "flex flex-col gap-3.5",
        compact &&
          "rounded-2xl border border-border bg-card p-4 text-card-foreground shadow-xs sm:p-5",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <h2
          id="choose-a-service"
          className="text-xs font-medium tracking-widest text-muted-foreground uppercase"
        >
          Choose a service
        </h2>
        <Badge variant="muted" className="tabular-nums">
          {choosable.length} available
        </Badge>
      </div>

      <ul
        className={cn(
          "grid gap-2.5",
          compact ? "grid-cols-1" : "sm:grid-cols-2",
        )}
      >
        {choosable.map((service) => {
          const chosen = service.id === selectedId;
          const formattedPrice =
