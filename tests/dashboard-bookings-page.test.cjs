"use strict";

// Rendered owner Bookings list (/dashboard):
//   - signed-out redirect, stranger "Not the owner" denial, and authenticated owner shell;
//   - GET date-range/status/page filter form with associated labels;
//   - total match count, 50-row pagination links, refund_required badge, and detail links;
//   - strict PII rule: customerName rendered on list rows, zero email/phone in list HTML,
//     URLs, or console output.

const assert = require("node:assert/strict");
const { after, beforeEach, describe, it } = require("node:test");

const {
  attributeOf,
  renderedMarkup,
  tagsOf,
} = require("./support/render-markup.cjs");
