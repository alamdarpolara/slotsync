"use strict";

// One refusal the suite cannot produce inside itself: a deployment with no provider credentials.
//
// `env` resolves the whole schema on first read and memoises it, and the support modules this suite
// requires assign obviously-fake credentials before anything reads it — which is what makes every other
// case reachable. So a process that wants a variable to be *missing* has to be a process of its own,
// spawned with the provider variables deleted from its environment. This is that process.
//
// It seeds one hold, posts one pay form, and writes one JSON document to the file it was given: where
// the action sent the customer, what it reported, how many times it reached for the network, and what
// it left in the database. A file rather than stdout, because requiring the test runner's harness makes
// node print a TAP summary on the way out and a parent that parsed stdout would be parsing two voices.
//
// It shares a database with the suite that spawned it, so it adds two rows and removes exactly those
// two, and it holds a slot no fixture in the parent uses. A process that emptied every table would take
// the parent's services with it: the case that spawned it would pass and the next one would fail for a
// reason that has nothing to do with it.

require("./load-typescript.cjs").install();

const { writeFileSync } = require("node:fs");

const { inActionScope } = require("./request-scope.cjs");

const { eq } = require("drizzle-orm");

const {
  addService,
  close,
  db,
  schema,
  seedBusiness,
} = require("./harness.cjs");

const { pay } = require("@/app/book/actions/pay");
const { holdPath } = require("@/lib/links");

const OUT_FILE = process.argv[2];

const KOLKATA = "Asia/Kolkata";

// A day of its own, so a row this process failed to clean up cannot collide with a fixture in the suite
// that spawned it and turn the next case's failure into a mystery.
const STARTS_AT = new Date("2027-06-21T05:00:00.000Z");
const ENDS_AT = new Date("2027-06-21T06:00:00.000Z");

async function main() {
  let calls = 0;

  // Counted and refused: the whole point of the case is that a provider nobody has credentials for is
  // answered before anything is sent, so a call here is the case failing loudly rather than quietly
  // reaching a real provider with whatever the machine had configured.
  globalThis.fetch = async () => {
    calls += 1;

    throw new Error("the probe reached the network");
  };

  const settings = await db.select().from(schema.businessSettings);

  // Seeded only when the parent has not: `seedBusiness` inserts, so calling it again would leave two
  // settings rows and the case would be about whichever one the read happened to pick.
  if (settings.length === 0) {
    await seedBusiness(KOLKATA);
  }

  const service = await addService({
    name: "Probe Haircut",
    durationMinutes: 60,
    price: 120000,
    currency: "INR",
  });

  const [hold] = await db
    .insert(schema.bookings)
    .values({
      serviceId: service.id,
      startsAt: STARTS_AT,
      endsAt: ENDS_AT,
      status: "pending",
      holdExpiresAt: new Date(Date.now() + 600_000),
      customerName: null,
      customerEmail: null,
      customerPhone: null,
    })
    .returning();

  const form = new FormData();

  form.set("holdId", hold.id);
  form.set("serviceId", service.id);
  form.set("date", "2027-06-21");
  form.set("customerName", "Probe Customer");
  form.set("customerEmail", "probe@example.com");
  form.set("customerPhone", "9876543210");

  const warnings = [];
  const reported = console.warn;

  console.warn = (...parts) => warnings.push(parts.join(" "));

  let location = null;
  let returned = false;

  try {
    await inActionScope({ path: holdPath(hold.id) }, async () => {
      const error = await pay(form).then(
        () => null,
        (thrown) => thrown,
      );

      if (error === null) {
        returned = true;

        return;
      }

      location = String(error.digest).split(";")[2];
    });
  } finally {
    console.warn = reported;
  }

  const payments = await db
    .select()
    .from(schema.payments)
    .where(eq(schema.payments.bookingId, hold.id));
  const [booking] = await db
    .select()
    .from(schema.bookings)
    .where(eq(schema.bookings.id, hold.id));

  writeFileSync(
    OUT_FILE,
    `${JSON.stringify({
      holdId: hold.id,
      location,
      returned,
      warnings,
      calls,
      payments: payments.length,
      bookingStatus: booking?.status ?? null,
      customerName: booking?.customerName ?? null,
    })}\n`,
  );

  await tidy(service.id, hold.id);
}

// The two rows this process added, and nothing else. In a finally of its own, because a probe that
// failed halfway and left a hold behind would fail a case in the suite that spawned it.
async function tidy(serviceId, holdId) {
  try {
    await db
      .delete(schema.payments)
      .where(eq(schema.payments.bookingId, holdId));
    await db.delete(schema.bookings).where(eq(schema.bookings.id, holdId));
    await db.delete(schema.services).where(eq(schema.services.id, serviceId));
  } finally {
    await close();
  }
}

main().catch(async (error) => {
  writeFileSync(OUT_FILE, `${JSON.stringify({ failed: String(error) })}\n`);

  await close();

  process.exitCode = 1;
});
