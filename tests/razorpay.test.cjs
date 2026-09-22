"use strict";

// Razorpay, proved without touching Razorpay.
//
// The contract in `tests/provider-contract.test.cjs` runs against `RazorpayProvider` on a scripted
// transport, so the fifteen cases there are also cases about this module. What is here is everything the
// contract cannot say: the exact bytes of the request, the exact bytes of a signed delivery, the two
// different keys and what each is for, and the fact that no file outside the provider module knows a
// Razorpay endpoint or header.
//
// No case reaches a network and no case reads a credential from the machine: the three Razorpay variables
// are assigned in `tests/support/razorpay-provider.cjs` to values that are obviously fake, so this file
// behaves the same on a machine that has real keys and on one that has none.

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
