import { Check } from "lucide-react";

import { cn } from "@/lib/utils";

const STEPS = [
  { number: 1, label: "Choose time" },
  { number: 2, label: "Hold & pay" },
  { number: 3, label: "Confirmation" },
] as const;

export function BookingStepper({ currentStep }: { currentStep: 1 | 2 | 3 }) {
  return (
    <ol
      aria-label="Booking progress"
      className="flex flex-wrap items-center gap-2 text-xs"
    >
      {STEPS.map((step, index) => {
        const completed = step.number < currentStep;
        const active = step.number === currentStep;

        return (
          <li key={step.number} className="flex items-center gap-2">
            <span
              aria-current={active ? "step" : undefined}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-medium",
                active
                  ? "border-primary bg-primary/15 text-foreground"
                  : completed
                    ? "border-border bg-secondary text-secondary-foreground"
                    : "border-border/60 bg-card/50 text-muted-foreground",
              )}
            >
              <span
                className={cn(
                  "inline-flex size-4 items-center justify-center rounded-full font-mono text-[10px]",
                  active
                    ? "bg-primary text-primary-foreground"
                    : completed
                      ? "bg-chart-2 text-primary-foreground"
                      : "bg-muted text-muted-foreground",
                )}
              >
                {completed ? (
                  <Check aria-hidden="true" className="size-2.5" />
                ) : (
                  step.number
                )}
              </span>
              <span>{step.label}</span>
            </span>

            {index < STEPS.length - 1 ? (
              <span aria-hidden="true" className="text-muted-foreground/50">
                /
              </span>
            ) : null}
          </li>
        );
      })}
    </ol>
  );
}
