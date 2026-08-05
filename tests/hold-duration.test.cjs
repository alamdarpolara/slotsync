"use strict";

// The hold duration, and the moment it ends. Three claims, all about the one decision:
//
//   1. the duration is named once, in src/config/booking.ts, and the business_settings.hold_minutes
//      column that has existed since migration 0001 is still shipped and still read by nothing, so it
//      cannot be wired up by accident while the constant is the decision;
//   2. a hold written with a pinned now stops being a hold exactly HOLD_MINUTES later, measured
//      against the sweep that ships — at the last millisecond before the boundary and at it;
//   3. those are minutes of elapsed time, not of wall clock, which only differs on a night when the
//      clocks move, so that is the night this measures.
//
// The grid is not involved: what blocks a slot is already settled in tests/slots.test.cjs, and this
// file is about when a hold stops being one.

const assert = require("node:assert/strict");
