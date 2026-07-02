"use strict";

// A provider built the way the two real ones are: it constructs a request with `jsonRequest`, hands it to
// an injected transport, and maps whatever comes back through `callProvider`. Nothing here reaches a
// network, because the transport is a script.
//
// This exists so the contract in `tests/provider-contract.test.cjs` can be run against a provider whose
// order path is HTTP-shaped without depending on either real provider's credentials. `FakeProvider`
// proves the interface, `razorpay.ts` and `stripe.ts` prove the two wire formats, and this one proves the
// transport underneath both.

const { createFakeProvider } = require("@/services/payments/fake");
const {
  callProvider,
  jsonRequest,
  readJson,
} = require("@/services/payments/transport");
