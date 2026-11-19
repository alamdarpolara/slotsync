"use strict";

// Bounded owner bookings list and single-booking detail reads:
//   - business-timezone date-range defaults (today..+14d inclusive) and DST boundaries;
//   - newest-first ordering (starts_at DESC, id DESC), page size 50, and total match count;
//   - status filter, lazy hold expiry before read, and GET empty-string normalization;
//   - strict PII boundary (customerName only on list rows; full customer details on detail only;
//     unknown/PII URL parameters rejected; zero PII logged).

const assert = require("node:assert/strict");
const { after, beforeEach, describe, it } = require("node:test");

const {
  addBooking,
  addService,
  bookingsService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
  validation,
} = require("./support/harness.cjs");
const {
  OWNER_BOOKINGS_DEFAULT_RANGE_DAYS,
  OWNER_BOOKINGS_PAGE_SIZE,
} = require("@/config/booking");
const { listOwnerBookingsPage } = require("@/db/queries/bookings");

const ABSENT_ID = "00000000-0000-4000-8000-000000000000";

beforeEach(async () => {
  await emptyEveryTable();
});

after(async () => {
  await emptyEveryTable();
  await close();
});

describe("owner bookings query validation", () => {
  it("normalizes empty GET form strings to defaults and parses valid filters", () => {
    const emptyForm = validation.readOwnerBookingsQuery({
      from: "",
      to: "",
      status: "",
      page: "",
    });

    assert.deepEqual(emptyForm, {
      status: "usable",
      query: {
        from: undefined,
        to: undefined,
        status: undefined,
        page: 1,
      },
    });

    const explicit = validation.readOwnerBookingsQuery({
      from: "2026-11-28",
      to: "2026-12-12",
      status: "confirmed",
      page: "2",
    });

    assert.deepEqual(explicit, {
      status: "usable",
      query: {
        from: "2026-11-28",
        to: "2026-12-12",
        status: "confirmed",
        page: 2,
      },
    });
  });

  it("refuses reversed ranges, impossible dates, bad pages, duplicate arrays, and PII query keys", () => {
    for (const bad of [
      { from: "2026-12-15", to: "2026-12-01" },
      { from: "2027-02-29" },
      { status: "archived" },
      { page: "0" },
      { page: "-1" },
      { status: ["confirmed", "pending"] },
      { email: "alice@example.com" },
      { customer: "Alice Sharma" },
      { phone: "+919876543210" },
    ]) {
      const parsed = validation.readOwnerBookingsQuery(bad);

      assert.equal(parsed.status, "invalid", JSON.stringify(bad));
    }
  });
});
