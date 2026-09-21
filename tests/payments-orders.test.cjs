"use strict";

// Making an order: what the transaction claims, what happens after it commits, and what a failure
// leaves behind.
//
// The shape of this suite follows the claim the service makes. The first half is about refusals that
// write nothing at all. The middle is about the row a success writes — and the amount and currency on
// it come from the service row, which is proved by handing the caller a different amount and watching
// it be ignored. The last part is the two things that are easy to get wrong and impossible to see from
// one request in turn: two requests arriving together, measured rather than asserted to be concurrent,
// and a provider that fails, which has to leave the hold alive and the retry one click away.
//
// No case reaches a provider. Both are driven by the scripted transports the provider suites use, so
// what is being tested is this service's decisions and not somebody else's uptime.

const assert = require("node:assert/strict");
