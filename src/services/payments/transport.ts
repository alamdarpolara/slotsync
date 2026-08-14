import { PROVIDER_REQUEST_TIMEOUT_MS } from "@/config/payments";

import type { OrderFailure } from "./provider";

// The one place in this application that talks to a network about a payment.
//
// A transport is a function from a request that has already been built to a response that has not
// been read yet, and it is injected into every provider constructor. Two things follow, and both are
// the reason this file exists rather than a `fetch` call inside each provider module. No test reaches
// a network: the sandbox does have egress — `api.stripe.com` answered 404 and `api.razorpay.com`
// answered 401 with no credentials sent — so injecting the transport is a choice and not a necessity,
// and the choice is that a test which reaches a provider fails on somebody else's outage and cannot be
// re-run as a proof. And no provider module owns its own `fetch`, so "nothing outside a provider module
// knows a wire format" stays true even of the part of a provider that leaves the building.
//
// Five shapes arrive and five typed results leave: a timeout, a 4xx, a 5xx, a body that is not the JSON
// or the form it claimed to be, and a duplicate the provider refuses. None becomes a throw and none
// becomes a 500, because every one of them is an expected condition a customer has to be able to
// recover from — the hold is still alive, and a second click is a second attempt.

