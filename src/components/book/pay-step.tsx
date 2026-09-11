import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { PaySubmission } from "@/lib/pay-submission";
import type { RenderedHold } from "@/services/hold";

import { PAY_FIELDS, PAY_STEP } from "./state-copy";

// The pay step, and the reason it is a server component with no client half.
//
// Three fields, a hidden triplet and a submit are everything this step needs, and a plain HTML form
// delivers all of it with JavaScript off: the action it posts to is the same one a browser with
// JavaScript on posts to, and what comes back is a redirect this page renders rather than a payload
// something in the browser has to interpret. The one part of paying that genuinely needs a browser —
// a provider's own checkout opening over this page — arrives beside this component and not inside it,
// so the step that collects a name, an address and a number is not the step that carries a script.
//
// A label element rather than the `Label` primitive in `src/components/ui`, and that is a deliberate
// refusal: that primitive is a client component, because the design system builds it on a Radix root,
// and importing it here would put a client half in a route whose whole design is that it has none. A
// plain `<label htmlFor>` is what the primitive renders anyway, minus the behaviour this form does not
// want — and the association the spec asks for is the `for` attribute, not the library.
//
// The identifier, the service and the date arrive as props for the reason the card's do: a component
// cannot reach into `app`, and the route that renders this form owns which action it posts to and
// which hold it is for. All three go back in the POST as hidden fields, because the action reads them
// from the form and refuses a submission whose own hidden fields are not ones this page could have
// sent.

// Stable ids rather than generated ones. The page renders one pay step, so a fixed prefix cannot
// collide with itself, and an id a case can write down is an id a case can assert an
// `aria-describedby` points at — a generated one would make the association untestable from markup.
const fieldId = (name: string) => `pay-${name}`;
const messageId = (name: string) => `pay-${name}-message`;

// Which of the row's three stored details belongs to which field. Written as a map rather than as a
// fourth member of PAY_FIELDS, because the copy table names what a person reads and this names what a
// column holds, and one list doing both would tie a sentence to a schema.
const STORED_FOR_FIELD = {
  customerName: "name",
  customerEmail: "email",
  customerPhone: "phone",
} as const;

export function PayStep({
  hold,
  holdId,
  submission,
  action,
}: {
  hold: RenderedHold;
  holdId: string;
  // The refused submission the action left in the cookie, or null when the last one was not refused —
  // or when there has not been one. Null is the common case and the empty form is the honest rendering
  // of it: there is nothing to show back.
  submission: PaySubmission | null;
  action: (input: FormData) => Promise<void>;
}) {
  const issues = new Map(
    (submission?.issues ?? []).map((issue) => [issue.field, issue.message]),
  );

  // What each field shows, in the order the two sources are worth believing.
  //
  // A refused submission's own text first, and verbatim: the cookie carries what the visitor typed
  // rather than what the parser made of it, so a field answers a person with their own spelling —
  // capitals, spaces and all — instead of a value the form appears to have invented. Then the row, for
  // a hold whose details were stored when an order was claimed: a visitor sent back here finds what
  // they already gave rather than three empty fields asking again. Then nothing.
  const valueOf = (name: keyof typeof STORED_FOR_FIELD): string => {
    if (submission !== null) {
      return submission[name];
    }

    return hold.customer === null ? "" : hold.customer[STORED_FOR_FIELD[name]];
  };

  return (
    <Card aria-labelledby="the-pay-step" className="w-full max-w-md">
      <CardHeader>
        <CardTitle>
          <h2
            id="the-pay-step"
            className="font-heading text-base leading-snug font-medium"
          >
            {PAY_STEP.heading}
          </h2>
        </CardTitle>
        <CardDescription>{PAY_STEP.description}</CardDescription>
      </CardHeader>

      <CardContent>
        <form action={action} className="flex flex-col gap-4">
          <input type="hidden" name="holdId" value={holdId} />
          <input type="hidden" name="serviceId" value={hold.hold.serviceId} />
          <input type="hidden" name="date" value={hold.date} />

          {PAY_FIELDS.map((field) => {
            const id = fieldId(field.name);
            const message = issues.get(field.name);
            const value = valueOf(field.name);

            return (
              <div key={field.name} className="flex min-w-0 flex-col gap-2">
                {/* A real association rather than a placeholder doing double duty: the label is what a
                    screen reader announces and what a click aims at, and the placeholder this form has
                    none of is the part that disappears the moment somebody types.
                    Associated twice over — the control nested inside the label as well as named by its
                    `for` — because that is what this repository's accessibility rules ask of a label,
                    and both are true HTML rather than one satisfying a linter: a nested control is the
                    label's own, and the `for` says which one it is when a screen reader asks by id. The
                    text sits in a span so the label can be the layout and the input keep its own
                    leading. */}
                <label htmlFor={id} className="flex min-w-0 flex-col gap-2">
                  <span className="text-sm leading-none font-medium select-none">
                    {field.label}
                  </span>

                  <Input
                    id={id}
                    name={field.name}
                    type={field.type}
                    autoComplete={field.autoComplete}
                    required
                    // Uncontrolled on purpose. A server-rendered value is what the field starts with,
                    // and `value` would make React expect a change handler this route has no JavaScript
                    // to supply; `defaultValue` renders the same attribute and asks for nothing back.
                    defaultValue={value === "" ? undefined : value}
                    // Both halves of the association a refused field needs: the flag a screen reader
                    // announces, and a pointer at the element carrying the sentence. Undefined rather
                    // than false or an empty string when the field is fine, so an accepted field renders
                    // no attribute at all and nothing on the page points at an id that does not exist.
                    aria-invalid={message === undefined ? undefined : true}
                    aria-describedby={
                      message === undefined ? undefined : messageId(field.name)
                    }
                  />
                </label>

                {/* The sentence beside the field it is about rather than only in a summary at the top,
                    which is what makes it reachable in the order the fields are read in. Outside the
                    label, so a click on the sentence does not move the caret into the field it is
                    describing. It is the schema's own words, character for character: the action stored
                    what the parse refused with, and a paraphrase written here would be a paraphrase the
                    customer ends up reading. */}
                {message === undefined ? null : (
                  <p
                    id={messageId(field.name)}
                    className="text-sm break-words text-destructive"
                  >
                    {message}
                  </p>
                )}
              </div>
            );
          })}

          {/* Inside the form rather than in a card footer, because a footer outside it would be a
              button that submits nothing. Full width at 360px and its own width from `sm` up, the same
              way the two controls in the card above behave. */}
          <Button type="submit" size="lg" className="w-full sm:w-auto">
            {PAY_STEP.submit}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
