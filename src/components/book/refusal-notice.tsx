import type { StateCopy } from "./state-copy";

// What the visitor's last attempt came to, carried back in the link that brought them here. It sits
// above the times rather than instead of them: a refusal explains the list below and does not replace
// it, so the day goes on showing whatever it has.
//
// A polite live region rather than role="status", because the role asks for an <output> and this is
// not a form result: it is a panel with its own heading, and aria-live gives the same announcement
// without borrowing an element that means something else. It matters when the visitor gets here by a
// client-side navigation — the action's redirect, with JavaScript on — where the panel arrives without
// a new document and nothing else would say that anything happened. Its own heading id because the day
// notice can be on the page at the same time and two elements sharing an id is a broken reference.
export function RefusalNotice({ copy }: { copy: StateCopy }) {
  return (
    <section
      aria-live="polite"
      aria-atomic="true"
      aria-labelledby="the-refusal"
      className="flex flex-col gap-2 rounded-xl bg-card p-4 ring-1 ring-foreground/10"
    >
      <h2
        id="the-refusal"
        className="font-heading text-lg leading-snug font-medium text-foreground"
      >
        {copy.title}
      </h2>
      <p className="text-sm text-muted-foreground">{copy.description}</p>
    </section>
  );
}
