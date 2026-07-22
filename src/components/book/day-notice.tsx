import type { StateCopy } from "./state-copy";

// A day the page can explain but not fill. The picker stays above it, because it is the way back to
// a service that does have times, and so does the navigator wherever there is a day to move from:
// the sentence says why the list below is empty, not that the page has given up.
export function DayNotice({ copy }: { copy: StateCopy }) {
  return (
    <section
      aria-labelledby="the-day"
      className="flex flex-col gap-2 rounded-xl bg-card p-4 ring-1 ring-foreground/10"
    >
      <h2
        id="the-day"
        className="font-heading text-lg leading-snug font-medium text-foreground"
      >
        {copy.title}
      </h2>
      <p className="text-sm text-muted-foreground">{copy.description}</p>
    </section>
  );
}
