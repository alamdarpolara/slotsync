"use strict";

// The eight explanations, the six refusals and the five hold states, with no database and no harness:
// they are strings, so what can be checked here is that no two of them share words, that a closed date
// is not described as an unoperated weekday, that a time somebody else took is not described as a time
// that was never offered, that a hold which ran out of time is not described as one somebody let go,
// and that none of them promises what these pages cannot do or blames the visitor for anything.

const assert = require("node:assert/strict");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const {
  copyFor,
  HELD_UNTIL,
  holdCopyFor,
  holdLine,
  noticeCopyFor,
  PAY_FIELDS,
  payNoticeCopyFor,
  paymentReturnCopyFor,
  PAY_STEP,
  PRICE_UNAVAILABLE,
  RELEASE_HOLD,
  unavailableServicesLine,
} = require("@/components/book/state-copy");
