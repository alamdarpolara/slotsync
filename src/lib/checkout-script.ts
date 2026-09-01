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
