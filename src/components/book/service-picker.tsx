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
            formatPrice(service.price, service.currency) ?? PRICE_UNAVAILABLE;

          return (
            <li key={service.id}>
              <Link
                href={bookHref({ service: service.id, date })}
                scroll={false}
                aria-current={chosen ? "true" : undefined}
                className={cn(
                  "group flex h-full flex-col gap-2.5 rounded-xl border p-4 text-card-foreground transition-all outline-none focus-visible:ring-3 focus-visible:ring-ring",
                  chosen
                    ? "border-primary bg-primary/10 shadow-xs"
                    : "border-border bg-background/70 hover:-translate-y-0.5 hover:border-primary/40 hover:bg-muted/40",
                )}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="font-heading text-base leading-snug font-semibold text-foreground">
                    {service.name}
                  </span>
                  {chosen ? (
                    <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                      <Check aria-hidden="true" className="size-3" />
                    </span>
                  ) : null}
                </div>

                {service.description ? (
                  <span className="text-sm leading-relaxed text-muted-foreground">
                    {service.description}
                  </span>
                ) : null}

                <span className="mt-auto flex flex-wrap items-center justify-between gap-2 pt-1 text-xs">
                  <span className="inline-flex items-center gap-1 rounded-md bg-secondary px-2 py-0.5 font-medium text-secondary-foreground tabular-nums">
                    <Clock aria-hidden="true" className="size-3" />
                    {formatDuration(service.durationMinutes)}
                  </span>
                  <span className="font-heading text-sm font-semibold text-foreground tabular-nums">
                    {formattedPrice}
                  </span>
                </span>
              </Link>
            </li>
          );
        })}
      </ul>

      {unavailable ? (
        <p className="max-w-prose text-xs text-muted-foreground">
          {unavailable}
        </p>
      ) : null}
    </section>
  );
}
