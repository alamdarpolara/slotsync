"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

// Required before loading webhook routes so synthetic Razorpay/Stripe env variables are available.
require("./support/razorpay-provider.cjs");
require("./support/stripe-provider.cjs");

const {
  readSource,
  repoRelative,
  sourcesInSrc,
  stripComments,
} = require("./support/sources.cjs");
