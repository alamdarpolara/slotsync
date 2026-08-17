"use strict";

// The migration the five approved schema gaps needed, and the rules it puts in the database.
//
// Five claims, one per gap:
//
//   1. a payment row is written before a payment exists, so it carries the provider's ORDER
//      reference and its PAYMENT reference is nullable — and two unpaid rows for two different
//      bookings do not collide on a null, while a real duplicate payment reference still does;
//   2. one booking mints one live order, so two clicks on a pay button are a constraint and not a
//      promise the service keeps — with `failed` excluded, because a declined card has to be
//      retryable on the same booking;
//   3. a captured payment that owes a refund can say so, and only a captured one can;
//   4. a webhook delivery records what came of it, so a refusal survives somewhere better than a log;
//   5. a webhook delivery can point at the booking it was about, and can point at nothing.
//
// Plus the two things that keep the migration honest: that it is one new file and that the twelve
// files before it are untouched, so the change was added rather than rewritten; and that the live
// database agrees with the TypeScript, read out of pg_indexes and information_schema rather than
// asserted from the schema module that generated it.
//
// Every refusal is read off the driver error's cause, because that is where PostgreSQL puts the
// SQLSTATE and the constraint name, and the constraint name is what src/db/errors.ts classifies on.

