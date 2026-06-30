"use strict";

// Whether a set of calls was really in flight together, measured rather than claimed.
//
// Promise.all over eight tasks is not evidence of concurrency on its own, and a case that says "eight
// holds at once" without a measurement is a case that would still pass if somebody rewrote it as a loop
// of awaits. What is measured here is how many of the tasks were inside the database at the same
// instant: for each task, the span from the first statement it issued to the last one that returned,
// and then how many of those spans cover one instant. Two spans overlapping is two transactions in
// flight, which is the contention the advisory lock exists for, and a sequential loop scores one.
//
// The spans are built from the driver rather than from the tasks' own start and finish, because a task
// can await anything before it touches the database and a wrapper timer around it would report eight
// overlapping tasks that never met in PostgreSQL. Statements are attributed to the task that issued
// them with an AsyncLocalStorage tag: the hook is on the driver's prototype, so eight transactions
// interleave their statements on the way out and the hook cannot tell them apart by itself.
//
// The tag reaches a statement issued on a transaction's own client, and does not reach one sent
// straight to the pool: pg's Pool takes the caller's query, finds a client from its own queue and calls
// that client from inside its own callback, which is an async context of the pool's making rather than
// the caller's. Such a statement is recorded with no task against it and left out of every span, so a
// task that never opens a transaction has no span at all and the peak falls — loudly, in a case that
// asserts the peak, rather than quietly as a measurement of nothing. A hold is always a transaction, so
// this is a limit on what the helper can see and not on what the races can prove; unattributed
// statements are counted in the result so a case can say there were none.
//
// The lock statement's own duration is reported as well and not asserted, because it is the interesting
// number without being a guarantee: a transaction that waits on the lock runs that statement for as
// long as the one in front of it takes to commit, and a transaction that arrives after the commit runs
// it for no time at all. Both are correct outcomes of one race.

const { AsyncLocalStorage } = require("node:async_hooks");

const pg = require("pg");

const tags = new AsyncLocalStorage();

// The largest number of [started, ended) intervals covering a single instant. Ends are ordered before
// starts at the same instant, so two intervals that only touch are not counted as overlapping.
function peakOverlap(spans) {
  const events = [];

  for (const span of spans) {
    if (span.started === null || span.ended === null) continue;

    events.push({ at: span.started, delta: 1 });
    events.push({ at: span.ended, delta: -1 });
  }

  events.sort((a, b) =>
    a.at < b.at ? -1 : a.at > b.at ? 1 : a.delta - b.delta,
  );

  let live = 0;
  let peak = 0;

  for (const event of events) {
    live += event.delta;

    if (live > peak) peak = live;
  }

  return peak;
}

const milliseconds = (span) => Number(span.ended - span.started) / 1e6;

// Runs every task, and reports what overlapped. `matching` picks the statements whose durations are
// worth reporting separately — the advisory lock, for a hold — and does not affect the measurement.
async function inFlight(tasks, options = {}) {
  const pattern = options.matching ?? null;
  const statements = [];
  const original = pg.Client.prototype.query;

  pg.Client.prototype.query = function (...args) {
    const query = args[0];
    const text = typeof query === "string" ? query : String(query?.text ?? "");
    const tag = tags.getStore();
    const started = process.hrtime.bigint();
    const record = {
      index: tag === undefined ? -1 : tag.index,
      text,
      started,
      ended: null,
    };

    statements.push(record);

    const finish = () => {
      record.ended = process.hrtime.bigint();
    };

    // The driver is called both ways: a transaction's own client answers with a promise, and a query
    // sent to the pool arrives with a callback for pg to invoke when the client is free.
    const last = args[args.length - 1];

    if (typeof last === "function") {
      args[args.length - 1] = (...passed) => {
        finish();

        return last(...passed);
      };

      return original.apply(this, args);
    }

    const result = original.apply(this, args);

    if (result && typeof result.then === "function") {
      return result.then(
        (value) => {
          finish();

          return value;
        },
        (error) => {
          finish();

          throw error;
        },
      );
    }

    finish();

    return result;
  };

  try {
    const results = await Promise.all(
      tasks.map((task, index) => tags.run({ index }, task)),
    );

    // One span per task, from the statements it issued: null when a task touched no database, which is
    // itself worth seeing rather than hiding behind a zero.
    const spans = tasks.map((_, index) => {
      const mine = statements.filter((statement) => statement.index === index);
      const done = mine.filter((statement) => statement.ended !== null);

      if (done.length === 0) {
        return { index, started: null, ended: null, statements: 0, ms: null };
      }

      const started = done.reduce(
        (earliest, statement) =>
          statement.started < earliest ? statement.started : earliest,
        done[0].started,
      );
      const ended = done.reduce(
        (latest, statement) =>
          statement.ended > latest ? statement.ended : latest,
        done[0].ended,
      );

      return {
        index,
        started,
        ended,
        statements: mine.length,
        ms: Number(ended - started) / 1e6,
      };
    });

    return {
      results,
      spans,
      statements,
      // Statements the tag could not reach, which is what a query sent straight to the pool looks like
      // from here. A case that measures a race wants this to be zero.
      unattributed: statements.filter((statement) => statement.index === -1)
        .length,
      peakInFlight: peakOverlap(spans),
      // The matching statements' own durations, tagged with the task that issued each one.
      waits: statements
        .filter(
          (statement) =>
            statement.ended !== null &&
            pattern !== null &&
            pattern.test(statement.text),
        )
        .map((statement) => ({
          index: statement.index,
          ms: milliseconds(statement),
        })),
    };
  } finally {
    pg.Client.prototype.query = original;
  }
}

module.exports = { inFlight, peakOverlap };
