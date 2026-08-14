// What the rest of the application may ask of a payment provider, and nothing more.
//
// This file is the whole of the architecture claim. Order creation, confirmation, the two webhook
// routes and the pay step all import it, and none of them imports a provider module: there is one
// interface, three implementations behind it, and no second place where a wire format is known. A
// provider SDK is not installed either — `package.json` has no `stripe` and no `razorpay` — so
// "nothing outside a provider module knows a wire format" holds by construction and not by discipline
// alone.
//
// Every answer is a typed result. Nothing here throws for an expected condition, because every way a
// provider can say no is something a customer has to be able to recover from, and a throw would turn
// a declined card into a 500.

// The two members of the `payment_provider` enum, which migration 0006 created and which this feature
// does not change. There is deliberately no third member for a test double: `FakeProvider` is
// constructed AS one of these two, so the default suite exercises both routing branches without a
// schema change, and without a value that every report and every owner-facing query would then have
// to filter out.
export type ProviderName = "razorpay" | "stripe";
