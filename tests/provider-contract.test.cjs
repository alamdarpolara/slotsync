"use strict";

// The contract every payment provider implementation has to satisfy, and the negative control that
// gives it teeth.
//
// This file is written before either real provider exists and runs, in the default suite, against
// `FakeProvider` alone. Prompts 26 and 27 hand it Razorpay and Stripe by name; nothing about the
// contract changes when they do, which is the point of writing it first. An implementation is handed
// over as four things — how to build it, how to produce the deliveries its own verification has to
// accept and refuse, how to make its next order fail, and how to read back the requests it was handed
// — because each provider signs differently and a contract that built deliveries itself would be a
// second place a wire format is known.
//
// Which implementations a run exercises is read from the environment, so the negative control is a
// command rather than an edit:
//
//   node --test tests/provider-contract.test.cjs                          # the default, green
//   SLOTSYNC_CONTRACT_PROVIDERS=broken-amount node --test tests/…         # the control, red
//
// The control is registered here rather than kept in a scratch file, because a negative control that
// cannot be re-run is a claim about a run nobody can repeat.

