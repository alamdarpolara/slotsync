// What the pay control may do, decided from the two facts a browser can actually have about a script
// it was asked to load.
//
// This is the networkless half of the checkout, and it lives here rather than in the component for a
// reason that is about proof rather than tidiness: no browser exists in the test suite, so a decision
// written inside a `useEffect` cannot be exercised at all, while a decision written as a function over
// two values can be asked both of its questions. The component renders what this returns and adds no
// opinion of its own, which is what makes the two halves of the same claim — this function's branches
// and the checklist step a person runs in a real browser — able to agree rather than merely rhyme.
//
// It sits in `lib` because it imports nothing from `src/` and because the component that uses it is the
// one client component the booking surface has. Nothing here reads the network, the clock or the
// environment: a pure answer to a question about a script element.

// The three states a script element can be in from the point of view of the code waiting on it. `failed`
// carries the reason because the browser hands one to `onerror` and a sentence that cannot say what went
// wrong is a sentence the customer has to guess at — though the reason is never a credential and never
// a URL with one in it, which is why it is a string this module did not construct.
export type CheckoutScriptState =
  | { state: "waiting" }
  | { state: "arrived" }
  | { state: "failed"; reason: string };

// What the control is allowed to do in that state, and what it says while doing it.
export type CheckoutControl =
  // The script is on its way. The button exists and is disabled, which is not the same as absent: a
  // control that appears later moves everything under it, and one that is disabled explains itself.
  | { kind: "wait" }
  // The script is there, so the checkout can be opened. `retrying` is true when a payment was already
  // refused in this visit, which is the same action with a different sentence above it.
  | { kind: "open"; retrying: boolean }
  // The script never arrived. The button asks for it again and is enabled, because the one thing this
  // state must not produce is a button that does nothing when pressed.
  | { kind: "retry" };

// A payment the provider refused, handed back by the checkout's own failure handler. It is a fact about
// the browser's visit rather than about the row: the webhook is what makes a payment real, and this is
// what the customer is told while they are still looking at the page.
export type CheckoutFailure = { message: string } | null;

export function checkoutControlFor(
  script: CheckoutScriptState,
  failure: CheckoutFailure,
): CheckoutControl {
  switch (script.state) {
    case "waiting":
      // A failure that arrived before the script did is still worth showing: the customer was told
      // something and then watched the page go quiet, which reads as the page not listening.
      return { kind: "wait" };

    case "arrived":
      return { kind: "open", retrying: failure !== null };

    case "failed":
      // Deliberately the same answer whether or not a payment was refused first. Asking for the script
      // again is the only step that exists when the script is not there, and a customer who was refused
      // a payment and then lost the network has one thing to press, not two.
      return { kind: "retry" };

    default: {
      // Total over the three states rather than able to answer anything: a fourth state added to the
      // union above is a compile error here instead of a silent fallthrough into `retry`.
      const unhandled: never = script;

      return unhandled;
    }
  }
}
