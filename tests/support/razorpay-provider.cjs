"use strict";

// `RazorpayProvider` on a scripted transport, plus the six categories of delivery its own verification
// has to accept and refuse, built in Razorpay's real wire shape.
//
// The credentials here are obviously fake and live in source on purpose: they protect nothing, and a test
// has to be able to reproduce a signature without reading an environment. They are assigned rather than
// defaulted so the suite behaves identically on a machine that does have Razorpay keys — a test that used
// the real ones would be a test that only passed for one operator.

const { createHmac } = require("node:crypto");

const {
  RAZORPAY_EVENT_ID_HEADER,
  RAZORPAY_SIGNATURE_HEADER,
  createRazorpayProvider,
} = require("@/services/payments/razorpay");
