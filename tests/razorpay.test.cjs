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
const { mkdtempSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const {
  readSource,
  repoRelative,
  sourcesInSrc,
} = require("./support/sources.cjs");
const {
  KEY_ID,
  KEY_SECRET,
  ORDER_ID,
  PAYMENT_ID,
  REFUND_ID,
  WEBHOOK_SECRET,
  createRazorpayImplementation,
  sign,
} = require("./support/razorpay-provider.cjs");

const razorpayModule = require("@/services/payments/razorpay");
const { RAZORPAY_EVENT_ID_HEADER, RAZORPAY_SIGNATURE_HEADER } = razorpayModule;
const {
  RAZORPAY_API_BASE_URL,
  RAZORPAY_CHECKOUT_SCRIPT_URL,
  RAZORPAY_EVENT_MAX_AGE_SECONDS,
} = require("@/config/payments");
const { readJson } = require("@/services/payments/transport");

const ROOT = join(__dirname, "..");
const PROVIDER_DIRECTORY = "src/services/payments/";
const CONFIG_FILE = "src/config/payments.ts";

const BOOKING_ID = "3f2b8c1e-6d4a-4f5b-9c2e-8a1d0e7f6b5c";
const REFUND_IDEMPOTENCY_KEY = "7d6c5b4a-3f2e-4d1c-8b0a-9f8e7d6c5b4a:1";

const ORDER = {
  bookingId: BOOKING_ID,
  amount: 120000,
  currency: "INR",
  description: "Haircut",
};

const REFUND = {
  bookingId: BOOKING_ID,
  providerPaymentId: PAYMENT_ID,
  amount: 120000,
  currency: "INR",
  idempotencyKey: REFUND_IDEMPOTENCY_KEY,
};

