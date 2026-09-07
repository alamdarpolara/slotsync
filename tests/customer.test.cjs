"use strict";

// The three customer details, the one region rule, and the two maskers. No database and no harness:
// this is a pure module, and the claims are about what a string becomes and what is refused.
//
// Five things are settled here:
//
//   1. each field trims, and the email folds case, so what is stored is the value an index can use as
//      a customer history rather than the value somebody typed;
//   2. a bare national number is read in the region the business's TIMEZONE implies — the same ten
//      digits becoming +91… under one zone and +1… under another is the case that proves the region is
//      read and not hardcoded;
//   3. a zone the table does not know refuses the bare form and asks for the international one, rather
//      than guessing a dialling code, and the international form works under every zone including those;
//   4. every refusal names the field and describes the requirement, and not one of them carries the
//      digits or the address that was typed;
//   5. the maskers are total — there is no input for which either hands back the value it was given.
//
// The region table is keyed by canonical zone rather than by spelling, and three cases below are about
// that alone: `Asia/Kolkata` and `Asia/Calcutta` are one place, `US/Eastern` and `America/New_York`
// are one place, and `Etc/UTC` and `UTC` are one place that implies no country at all.

const assert = require("node:assert/strict");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const {
  canonicalTimezone,
  customerDetailsSchema,
  customerEmailSchema,
  customerNameSchema,
  maskEmail,
  maskPhone,
  parseWith,
  payRequestSchema,
  readCustomerPhone,
  regionForTimezone,
} = require("@/validation");

const INDIA = "Asia/Kolkata";
const INDIA_CANONICAL = "Asia/Calcutta";
const NEW_YORK = "America/New_York";
const NO_REGION = "UTC";
const NOT_IN_TABLE = "Europe/London";

// The three details as a form would post them: text, because a form field is text.
const details = (overrides = {}) => ({
  customerName: "Ada Lovelace",
  customerEmail: "ada@example.com",
  customerPhone: "+919876543210",
  ...overrides,
});

const parseDetails = (timezone, overrides) =>
  parseWith(customerDetailsSchema(timezone), details(overrides));

// The issues for one field, as the path the schema names it by.
const issuesFor = (result, path) =>
  result.ok ? [] : result.issues.filter((issue) => issue.path === path);

