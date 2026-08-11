"use strict";

// The bookings row as the database enforces it, rather than as one insert path happens to fill it.
// A hold has no customer yet, so the three contact columns are nullable and the guarantee they used
// to carry as NOT NULL moved to the moment it can be met: bookings_confirmed_has_customer refuses a
// confirmed row that lacks any of them. Every case here writes raw SQL, because the point of a
// constraint is that it still holds when the application above it forgets.

const assert = require("node:assert/strict");
const { after, before, describe, it } = require("node:test");

const { sql } = require("drizzle-orm");

const {
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");

const TIMEZONE = "America/New_York";
const INTERVAL = 30;

// A hold on a midday slot, written the way the hold path will write it: a service, a slot, a status,
// an expiry, and nothing else.
const STARTS_AT = "2027-06-15T14:00:00.000Z";
const ENDS_AT = "2027-06-15T15:00:00.000Z";
const EXPIRES_AT = "2027-06-15T14:10:00.000Z";

const observed = {};

// Raw SQL, so a case can prove the database refuses a write that skipped every layer above it.
async function rawWrite(statement) {
  try {
    await db.execute(statement);

    return {};
  } catch (error) {
    // Drizzle wraps the driver error, so the SQLSTATE lives on the cause.
    const driver = error.cause ?? error;

    return { code: driver.code, constraint: driver.constraint };
  }
}

const theRow = async () => {
  const [found] = await db.select().from(schema.bookings);

  return found;
};

before(async () => {
  await emptyEveryTable();
  await seedBusiness(TIMEZONE, INTERVAL);
  observed.service = await addService({ name: "Haircut", durationMinutes: 60 });
});

after(async () => {
  await emptyEveryTable();
  await close();
});

describe("a hold, which has no customer yet", () => {
  it("is accepted with all three contact columns NULL", async () => {
    const failure = await rawWrite(
      sql.raw(
        `insert into bookings (service_id, starts_at, ends_at, status, hold_expires_at)
         values ('${observed.service.id}', '${STARTS_AT}', '${ENDS_AT}', 'pending', '${EXPIRES_AT}')`,
      ),
    );

    assert.deepEqual(failure, {});

    const held = await theRow();

    assert.equal(held.status, "pending");
    assert.equal(held.customerName, null);
    assert.equal(held.customerEmail, null);
    assert.equal(held.customerPhone, null);
    assert.equal(held.holdExpiresAt.toISOString(), EXPIRES_AT);
  });

  it("cannot be confirmed, and the database is what refuses it", async () => {
    // The expiry is cleared in the same statement, so bookings_hold_invariant is satisfied and the
    // only constraint left to violate is the contact one.
    observed.refused = await rawWrite(
      sql.raw(
        `update bookings set status = 'confirmed', hold_expires_at = null`,
      ),
    );

    assert.equal(observed.refused.code, "23514");
    assert.equal(
      observed.refused.constraint,
      "bookings_confirmed_has_customer",
    );
  });

  it("is left exactly as it was by the statement it refused", async () => {
    const held = await theRow();

    assert.equal(
      held.status,
      "pending",
      "still a hold, not a half-confirmed row",
    );
    assert.equal(held.holdExpiresAt.toISOString(), EXPIRES_AT);
    assert.equal(held.customerEmail, null);
  });

  it("confirms once the customer is on the row", async () => {
    const failure = await rawWrite(
      sql.raw(
        `update bookings set
           customer_name = 'Acceptance Customer',
           customer_email = 'customer@example.com',
           customer_phone = '0000000000',
           status = 'confirmed',
           hold_expires_at = null`,
      ),
    );

    assert.deepEqual(failure, {});

    const confirmed = await theRow();

    assert.equal(confirmed.status, "confirmed");
    assert.equal(
      confirmed.holdExpiresAt,
      null,
      "the invariant clears the expiry in the same statement",
    );
    assert.equal(confirmed.customerEmail, "customer@example.com");
  });

  it("cannot have a contact taken back off it", async () => {
    observed.takenBack = await rawWrite(
      sql.raw(`update bookings set customer_phone = null`),
    );

    assert.equal(observed.takenBack.code, "23514");
    assert.equal(
      observed.takenBack.constraint,
      "bookings_confirmed_has_customer",
      "the constraint guards the row in both directions, not only the way in",
    );
    assert.equal((await theRow()).customerPhone, "0000000000");
  });
});
